import { fitHeadDirection, HEAD_TARGETS } from "./tracking.js";

const SETTLE_MS = 650;
const HOLD_MS = 500;
const MAX_GAP_MS = 180;
const MIN_TURN = 0.068;

function average(samples, key) {
  const values = samples.map((sample) => sample[key]).filter(Number.isFinite);
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : undefined;
}

export function createHeadCalibration(show, complete) {
  const positions = [];
  let changeAt;
  let last;
  let anchor;
  let samples = [];
  let finished = false;
  const draw = (progress = 0) => show(HEAD_TARGETS[positions.length], positions.length, progress);
  draw();

  return (face, now) => {
    if (finished) return;
    changeAt ??= now;
    if (now - changeAt < SETTLE_MS) return;
    const center = positions[0];
    const valid = face && face.left <= 0.50 && face.right <= 0.50 &&
      (positions.length === 0 || (positions.length === 1 && Math.abs(face.yaw - center.yaw) >= MIN_TURN) ||
        (positions.length === 2 && Math.abs(face.pitch - center.pitch) >= MIN_TURN));
    if (!valid) {
      if (samples.length) { samples = []; anchor = null; draw(); }
      return;
    }
    if (!anchor || now - last > MAX_GAP_MS || Math.hypot(face.yaw - anchor.yaw, face.pitch - anchor.pitch) > 0.045) {
      samples = [];
      anchor = { yaw: face.yaw, pitch: face.pitch, time: now };
    }
    last = now;
    samples.push(face);
    const progress = Math.min(1, (now - anchor.time) / HOLD_MS);
    draw(progress);
    if (progress < 1 || samples.length < 6) return;

    positions.push(Object.fromEntries(["yaw", "pitch", "left", "right", "leftOpening", "rightOpening"].map((key) => [key, average(samples, key)])));
    samples = [];
    anchor = null;
    changeAt = now;
    if (positions.length < HEAD_TARGETS.length) { draw(); return; }
    finished = true;
    complete(fitHeadDirection(...positions));
  };
}
