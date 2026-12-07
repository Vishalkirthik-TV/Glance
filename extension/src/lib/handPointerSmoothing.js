const DEAD_ZONE = 0.0045;
const alpha = (cutoff, dt) => 1 - Math.exp(-2 * Math.PI * cutoff * dt);
const median = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

export function createHandPointerSmoothing() {
  let previousFrame;
  let olderFrame;
  let previousSample;
  let filtered;
  let displayed;
  let lastTime;
  let vx = 0;
  let vy = 0;

  return (point, now) => {
    if (!previousFrame || now - lastTime > 250) {
      olderFrame = null;
      previousFrame = previousSample = filtered = displayed = point;
      lastTime = now;
      vx = vy = 0;
      return displayed;
    }

    // A median across three frames discards isolated landmark jumps.
    const sample = olderFrame ? {
      x: median(olderFrame.x, previousFrame.x, point.x),
      y: median(olderFrame.y, previousFrame.y, point.y),
    } : previousFrame;
    olderFrame = previousFrame;
    previousFrame = point;

    const dt = Math.max(0.001, (now - lastTime) / 1000);
    const speedWeight = alpha(1.1, dt);
    vx += ((sample.x - previousSample.x) / dt - vx) * speedWeight;
    vy += ((sample.y - previousSample.y) / dt - vy) * speedWeight;
    previousSample = sample;
    lastTime = now;

    // Filter strongly at rest and loosen the filter during a sustained movement.
    const speed = Math.hypot(vx, vy);
    const cutoff = 1.1 + Math.min(10, 4.5 * Math.max(0, speed - 0.06));
    const weight = alpha(cutoff, dt);
    filtered = {
      x: filtered.x + (sample.x - filtered.x) * weight,
      y: filtered.y + (sample.y - filtered.y) * weight,
    };

    if (Math.hypot(filtered.x - displayed.x, filtered.y - displayed.y) > DEAD_ZONE) displayed = filtered;
    // Keep the full calibrated range reachable despite the small dead zone.
    const x = sample.x === 0 && filtered.x < DEAD_ZONE ? 0 : sample.x === 1 && filtered.x > 1 - DEAD_ZONE ? 1 : displayed.x;
    const y = sample.y === 0 && filtered.y < DEAD_ZONE ? 0 : sample.y === 1 && filtered.y > 1 - DEAD_ZONE ? 1 : displayed.y;
    if (x !== displayed.x || y !== displayed.y) displayed = { x, y };
    return displayed;
  };
}
