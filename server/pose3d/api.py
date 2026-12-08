"""
Local 3D pose service for the web app: upload a clip, get SAM 3D Body poses
back in the app's import format while the user already looks at MediaPipe's.

    .venv/bin/python pose3d/api.py [--port 8780] [--mode body|full] [--stride K]

POST   /jobs              multipart "video" → {id, status}
GET    /jobs/{id}         status: queued | loading | running | done | error | cancelled,
                          progress {done, total}, queuePosition, etaS, error
GET    /jobs/{id}/result  formmaxx-pose-v1 JSON (when done)
DELETE /jobs/{id}         cancel (the user picked another clip)
GET    /health

One worker runs one clip at a time (the model needs ~6 GB). Results are cached
by the clip's hash, so the same clip uploaded again is done at once.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import queue
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

import export_app

SERVER = Path(__file__).resolve().parents[1]
JOBS_DIR = SERVER / "jobs"
CACHE_DIR = JOBS_DIR / "cache"
MAX_UPLOAD_BYTES = 1 << 30
# Finished jobs are forgotten after this long (their cached result stays on disk).
JOB_TTL_S = 6 * 3600


@dataclass
class Job:
    id: str
    name: str
    key: str
    video: Path | None
    status: str = "queued"
    done: int = 0
    total: int = 0
    error: str | None = None
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    cancel: threading.Event = field(default_factory=threading.Event)

    def view(self, position: int | None) -> dict:
        eta = None
        if self.status == "running" and self.started and self.done > 1:
            rate = (time.time() - self.started) / self.done
            eta = round(rate * (self.total - self.done))
        return {
            "id": self.id,
            "video": self.name,
            "status": self.status,
            "progress": {"done": self.done, "total": self.total},
            "queuePosition": position,
            "etaS": eta,
            "error": self.error,
        }


class Service:
    def __init__(self, mode: str, stride: int, device: str | None):
        self.mode, self.stride, self.device = mode, stride, device
        self.jobs: dict[str, Job] = {}
        self.queue: queue.Queue[Job] = queue.Queue()
        self.lock = threading.Lock()
        self.runner = None
        self.loading = False
        threading.Thread(target=self._work, daemon=True, name="pose3d-worker").start()

    def cache_path(self, key: str) -> Path:
        return CACHE_DIR / f"{key}.app.json"

    def submit(self, name: str, video: Path, key: str) -> Job:
        job = Job(id=uuid.uuid4().hex[:12], name=name, key=key, video=video)
        with self.lock:
            self._forget_old()
            self.jobs[job.id] = job
            if self.cache_path(key).exists():
                job.status, job.finished = "done", time.time()
                self._drop_video(job)
                return job
        self.queue.put(job)
        return job

    def position(self, job: Job) -> int | None:
        if job.status != "queued":
            return None
        with self.lock:
            waiting = sorted((j for j in self.jobs.values() if j.status == "queued"), key=lambda j: j.created)
            busy = any(j.status in ("loading", "running") for j in self.jobs.values())
        if job.id not in [j.id for j in waiting]:
            return None
        return [j.id for j in waiting].index(job.id) + (1 if busy else 0)

    def _forget_old(self) -> None:
        now = time.time()
        for jid in [j.id for j in self.jobs.values() if j.finished and now - j.finished > JOB_TTL_S]:
            del self.jobs[jid]

    def _work(self) -> None:
        while True:
            job = self.queue.get()
            if job.cancel.is_set():
                self._drop_video(job)
                continue
            if self.cache_path(job.key).exists():
                # The same clip was uploaded twice before the first one finished.
                job.status, job.finished = "done", time.time()
                self._drop_video(job)
                continue
            print(f"[pose3d] job {job.id} ({job.name}) start", flush=True)
            try:
                if self.runner is None:
                    job.status = "loading"
                    self.loading = True
                    from run_clip import Runner  # heavy: torch + model weights

                    self.runner = Runner(device=self.device)
                    self.loading = False
                job.status, job.started = "running", time.time()

                def progress(done: int, total: int) -> None:
                    job.done, job.total = done, total

                result = self.runner.analyze(job.video, mode=self.mode, stride=self.stride, on_progress=progress, should_stop=job.cancel.is_set)
                result["video"] = job.name
                app = export_app.convert(result, "sam3d")
                tmp = self.cache_path(job.key).with_suffix(".tmp")
                tmp.write_text(json.dumps(app))
                tmp.replace(self.cache_path(job.key))
                job.status = "done"
                print(f"[pose3d] job {job.id} done: {job.total} frames in {time.time() - job.started:.0f}s", flush=True)
            except Exception as e:  # noqa: BLE001 — reported to the client
                from run_clip import Cancelled

                if isinstance(e, Cancelled):
                    job.status = "cancelled"
                else:
                    traceback.print_exc()
                    job.status, job.error = "error", f"{type(e).__name__}: {e}"
            finally:
                self.loading = False
                job.finished = time.time()
                self._drop_video(job)

    @staticmethod
    def _drop_video(job: Job) -> None:
        if job.video:
            job.video.unlink(missing_ok=True)
            job.video = None


def create_app(service: Service, origins: list[str]) -> FastAPI:
    app = FastAPI(title="FormMaxx 3D pose")
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?", allow_methods=["*"], allow_headers=["*"])

    def get(job_id: str) -> Job:
        job = service.jobs.get(job_id)
        if not job:
            raise HTTPException(404, "Không có job này (máy chủ có thể đã khởi động lại).")
        return job

    @app.get("/health")
    def health() -> dict:
        return {"ok": True, "engine": "SAM 3D Body", "mode": service.mode, "stride": service.stride, "modelLoaded": service.runner is not None}

    @app.post("/jobs")
    async def create(video: UploadFile) -> dict:
        JOBS_DIR.mkdir(exist_ok=True)
        CACHE_DIR.mkdir(exist_ok=True)
        suffix = Path(video.filename or "clip.mp4").suffix or ".mp4"
        dest = JOBS_DIR / f"{uuid.uuid4().hex}{suffix}"
        h = hashlib.sha256()
        size = 0
        with dest.open("wb") as f:
            while chunk := await video.read(1 << 20):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    f.close()
                    dest.unlink(missing_ok=True)
                    raise HTTPException(413, "Video quá lớn (tối đa 1 GB).")
                h.update(chunk)
                f.write(chunk)
        if size == 0:
            dest.unlink(missing_ok=True)
            raise HTTPException(400, "File rỗng.")
        key = f"{h.hexdigest()[:24]}-{service.mode}-s{service.stride or 'auto'}-fp16-x{export_app.EXPORT_REVISION}"
        job = service.submit(video.filename or dest.name, dest, key)
        return job.view(service.position(job))

    @app.get("/jobs/{job_id}")
    def status(job_id: str) -> dict:
        job = get(job_id)
        return job.view(service.position(job))

    @app.get("/jobs/{job_id}/result")
    def result(job_id: str):
        job = get(job_id)
        path = service.cache_path(job.key)
        if job.status != "done" or not path.exists():
            raise HTTPException(409, f"Chưa xong ({job.status}).")
        return FileResponse(path, media_type="application/json")

    @app.delete("/jobs/{job_id}")
    def cancel(job_id: str) -> dict:
        job = get(job_id)
        if job.status in ("queued", "loading", "running"):
            job.cancel.set()
            if job.status == "queued":
                job.status, job.finished = "cancelled", time.time()
        return job.view(None)

    return app


def main() -> None:
    import uvicorn

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=int(os.environ.get("POSE3D_PORT", 8780)))
    ap.add_argument("--mode", default=os.environ.get("POSE3D_MODE", "body"), choices=["body", "full"], help="body (default, ~1 s/frame on an M1 Pro) or full (+ hand refinement, ~3.8 s/frame)")
    ap.add_argument("--stride", type=int, default=int(os.environ.get("POSE3D_STRIDE", 0)), help="model every K-th frame; 0 (default) = auto, ~15 per second — the app interpolates the rest")
    ap.add_argument("--device", default=None)
    ap.add_argument("--origin", action="append", default=[], help="extra allowed web origin (localhost is always allowed)")
    args = ap.parse_args()

    # Uploads left over from a previous run.
    if JOBS_DIR.exists():
        for p in JOBS_DIR.iterdir():
            if p.is_file():
                p.unlink()
    service = Service(args.mode, args.stride, args.device)
    uvicorn.run(create_app(service, args.origin), host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
