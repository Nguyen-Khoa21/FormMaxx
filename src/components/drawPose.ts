import type { AnalysisResult } from "../exercises/types";
import { BODY_CONNECTIONS, BODY_JOINTS } from "../pose/landmarks";
import type { PoseFrame } from "../pose/types";
import { barYAt, type BarLine } from "../scene/bar";

const COLORS = {
  bone: "rgba(190, 242, 100, 0.9)", // lime-300
  joint: "#fafafa",
  warn: "#fbbf24", // amber-400
  error: "#f87171", // red-400
  label: "#ecfccb",
  labelBg: "rgba(9, 9, 11, 0.78)",
  /** Everyone who is not the athlete: shown so it is clear they were ignored. */
  other: "rgba(228, 228, 231, 0.85)", // zinc-200, dashed
  otherOutline: "rgba(9, 9, 11, 0.55)",
  /** The pull-up bar found in the picture. */
  bar: "rgba(56, 189, 248, 0.9)", // sky-400
};

const MIN_VIS = 0.4;

/** Dashed light-grey skeleton of a person who is not being analyzed. */
function drawOther(ctx: CanvasRenderingContext2D, p: PoseFrame, W: number, H: number, unit: number) {
  const pts = p.image;
  const seen = (i: number) => pts[i].visibility >= MIN_VIS;
  ctx.lineCap = "round";
  ctx.setLineDash([unit * 3, unit * 2.5]);
  // Dark outline first so the light dashes stay visible on bright backgrounds.
  for (const [color, width] of [
    [COLORS.otherOutline, unit * 2.2],
    [COLORS.other, unit],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (const [a, b] of BODY_CONNECTIONS) {
      if (!seen(a) || !seen(b)) continue;
      ctx.beginPath();
      ctx.moveTo(pts[a].x * W, pts[a].y * H);
      ctx.lineTo(pts[b].x * W, pts[b].y * H);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.other;
  ctx.strokeStyle = COLORS.otherOutline;
  ctx.lineWidth = unit * 0.6;
  for (const i of BODY_JOINTS) {
    if (!seen(i)) continue;
    ctx.beginPath();
    ctx.arc(pts[i].x * W, pts[i].y * H, unit * 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

export function drawPose(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  frame: PoseFrame | null,
  result: AnalysisResult,
  others: readonly PoseFrame[] = [],
  bar: Pick<BarLine, "a" | "b"> | null = null,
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
  const unit = Math.max(2, Math.min(W, H) / 220);
  for (const o of others) drawOther(ctx, o, W, H, unit);
  if (bar) drawBar(ctx, bar, W, H, unit);
  if (!frame) return;

  const pts = frame.image;
  const px = (i: number) => pts[i].x * W;
  const py = (i: number) => pts[i].y * H;
  const seen = (i: number) => pts[i].visibility >= MIN_VIS;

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

/** The pull-up bar found in the picture: a thin dashed line along it, a little past the hands. */
function drawBar(ctx: CanvasRenderingContext2D, bar: Pick<BarLine, "a" | "b">, W: number, H: number, unit: number) {
  const span = bar.b.x - bar.a.x;
  const x0 = bar.a.x - 0.4 * span;
  const x1 = bar.b.x + 0.4 * span;
  ctx.save();
  ctx.strokeStyle = COLORS.bar;
  ctx.lineWidth = unit * 0.8;
  ctx.setLineDash([unit * 4, unit * 3]);
  ctx.beginPath();
  ctx.moveTo(x0 * W, barYAt(bar, x0) * H);
  ctx.lineTo(x1 * W, barYAt(bar, x1) * H);
  ctx.stroke();
  ctx.restore();
}
