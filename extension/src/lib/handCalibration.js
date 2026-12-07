const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"];
const clamp = (value) => Math.max(0, Math.min(1, value));
const cross = (a, b) => a.x * b.y - a.y * b.x;
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function fitCorners(points) {
  const edges = points.map((point, i) => subtract(points[(i + 1) % 4], point));
  const turns = edges.map((edge, i) => cross(edge, edges[(i + 1) % 4]));
  if (turns.some((turn) => Math.abs(turn) < 0.001 || Math.sign(turn) !== Math.sign(turns[0]))) return null;

  // Two affine triangles share the diagonal, mapping every measured corner to its page corner.
  const [origin, ...rest] = points;
  const [right, diagonal, down] = rest.map((point) => subtract(point, origin));
  const topSide = cross(diagonal, right);
  const lowerArea = cross(diagonal, down);
  return (point) => {
    const offset = subtract(point, origin);
    if (cross(diagonal, offset) * topSide >= 0) {
      const y = cross(right, offset) / -topSide;
      return { x: clamp(cross(offset, diagonal) / -topSide + y), y: clamp(y) };
    }
    const x = cross(offset, down) / lowerArea;
    return { x: clamp(x), y: clamp(x + cross(diagonal, offset) / lowerArea) };
  };
}

export function createHandCalibration(emit, onStatus, onComplete) {
  const points = [];
  let samples = [];
  let anchor;
  let stableSince;
  let lastFrame = -Infinity;
  let nextSampleAt;
  let stopped = false;
  let previousStatus;

  function show(progress = 0, detected = false, canCapture = false, error = false) {
    const index = Math.min(points.length, CORNERS.length - 1);
    const corner = CORNERS[index];
    emit({ type: "calibrate", corner, progress });
    if (previousStatus?.index === index && previousStatus.detected === detected &&
        previousStatus.canCapture === canCapture && previousStatus.error === error) return;
    previousStatus = { index, count: CORNERS.length, corner, detected, canCapture, error };
    onStatus(previousStatus);
  }

  function capture(now = performance.now()) {
    if (stopped || samples.length < 2 || now - lastFrame > 350) return;
    const sum = samples.reduce((total, tip) => ({ x: total.x + tip.x, y: total.y + tip.y }), { x: 0, y: 0 });
    points.push({ x: sum.x / samples.length, y: sum.y / samples.length });
    samples = [];
    anchor = null;
    nextSampleAt = now + 550;
    if (points.length < CORNERS.length) { show(); return; }

    stopped = true;
    const mapPoint = fitCorners(points);
    if (!mapPoint) { show(0, false, false, true); return; }
    emit({ type: "clear" });
    onComplete(mapPoint);
  }

  show();
  return {
    capture,
    update(result, now) {
      nextSampleAt ??= now + 600;
      if (stopped || now < nextSampleAt) return;
      // Calibration uses the tracked fingertip even when the gesture classifier sees a tilted or relaxed hand.
      const tip = result.landmarks[0]?.[8];
      if (!tip || !Number.isFinite(tip.x) || !Number.isFinite(tip.y)) {
        if (samples.length) { samples = []; anchor = null; show(); }
        return;
      }
      if (!anchor || now - lastFrame > 350 || distance(tip, anchor) > 0.042) {
        anchor = tip;
        stableSince = now;
        samples = [];
      }
      lastFrame = now;
      samples.push(tip);
      if (samples.length > 12) samples.shift();
      const canCapture = samples.length >= 2;
      const previous = points.at(-1);
      const moved = !previous || distance(previous, tip) >= 0.028;
      const progress = moved ? clamp((now - stableSince) / 520) : 0;
      show(progress, true, canCapture);
      if (progress === 1 && samples.length >= 5) capture(now);
    },
  };
}
