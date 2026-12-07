import type { AnalysisResult } from "../exercises/types";
import { BODY_CONNECTIONS, BODY_JOINTS } from "../pose/landmarks";
import type { PoseFrame } from "../pose/types";

const COLORS = {
  bone: "rgba(190, 242, 100, 0.9)", // lime-300
  joint: "#fafafa",
  warn: "#fbbf24", // amber-400
  error: "#f87171", // red-400
  label: "#ecfccb",
  labelBg: "rgba(9, 9, 11, 0.78)",
};

const MIN_VIS = 0.4;

export function drawPose(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  frame: PoseFrame | null,
  result: AnalysisResult,
  mirrored: boolean,
) {
  const W = video.videoWidth;
  const H = video.videoHeight;
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  if (!frame) return;

  const pts = frame.image;
  const px = (i: number) => (mirrored ? 1 - pts[i].x : pts[i].x) * W;
  const py = (i: number) => pts[i].y * H;
  const seen = (i: number) => pts[i].visibility >= MIN_VIS;
  const unit = Math.max(2, Math.min(W, H) / 220);

  // Joint -> fault colour (errors win over warnings).
  const hot = new Map<number, string>();
  for (const f of result.liveFaults) {
    for (const j of f.joints) {
      if (f.severity === "error" || !hot.has(j)) hot.set(j, f.severity === "error" ? COLORS.error : COLORS.warn);
    }
  }

  ctx.lineCap = "round";
  ctx.lineWidth = unit * 1.6;
  for (const [a, b] of BODY_CONNECTIONS) {
    if (!seen(a) || !seen(b)) continue;
    const ca = hot.get(a);
    ctx.strokeStyle = ca && hot.get(b) ? ca : COLORS.bone;
    ctx.beginPath();
    ctx.moveTo(px(a), py(a));
    ctx.lineTo(px(b), py(b));
    ctx.stroke();
  }

  for (const i of BODY_JOINTS) {
    if (!seen(i)) continue;
    const c = hot.get(i);
    ctx.fillStyle = c ?? COLORS.joint;
    ctx.beginPath();
    ctx.arc(px(i), py(i), c ? unit * 2.6 : unit * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Angle labels next to the joint each one belongs to.
  ctx.font = `600 ${Math.round(unit * 6)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.textBaseline = "middle";
  for (const a of result.angles) {
    if (!seen(a.joint) || !Number.isFinite(a.value)) continue;
    const text = `${Math.round(a.value)}°`;
    const tw = ctx.measureText(text).width;
    const pad = unit * 2;
    const h = unit * 9;
    const x = px(a.joint) + unit * 5;
    const y = py(a.joint);
    ctx.fillStyle = COLORS.labelBg;
    ctx.beginPath();
    ctx.roundRect(x, y - h / 2, tw + pad * 2, h, unit * 2);
    ctx.fill();
    ctx.fillStyle = hot.get(a.joint) ?? COLORS.label;
    ctx.fillText(text, x + pad, y);
  }
}
