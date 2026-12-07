import { createHandPointerSmoothing } from "../lib/handPointerSmoothing.js";

const CLOSED = 0.50;
const OPEN = 0.45;
const MAX_DOUBLE_GAP_MS = 720;
export const HEAD_FACE_GRACE_MS = 200;
export const HEAD_TARGETS = [
  { x: 0.5, y: 0.5 },
  { x: 0.83, y: 0.5 },
  { x: 0.5, y: 0.82 },
];

const LEFT_EYE = [362, 385, 387, 263, 373, 380];
const RIGHT_EYE = [133, 158, 160, 33, 144, 153];
const clamp = (value) => Math.max(0, Math.min(1, value));

function eyeOpening(landmarks, indices, aspect) {
  const [a, b, c, d, e, f] = indices.map((index) => landmarks?.[index]);
  if (!a || !b || !c || !d || !e || !f) return undefined;
  const distance = (p, q) => Math.hypot((p.x - q.x) * aspect, p.y - q.y);
  const width = distance(a, d);
  return width > 0 ? (distance(b, f) + distance(c, e)) / (2 * width) : undefined;
}

function eyeClosure(score, opening, baselineScore, baselineOpening) {
  const baseline = Math.min(0.6, baselineScore ?? 0);
  const blend = clamp((score - baseline) / (1 - baseline));
  if (!Number.isFinite(opening) || !(baselineOpening > 0)) return blend;
  const lid = clamp((1 - opening / baselineOpening) / 0.5);
  return Math.max(lid, blend);
}

export function readFace(result, aspect = 1) {
  const matrix = result.facialTransformationMatrixes[0]?.data;
  const eyes = result.faceBlendshapes[0]?.categories;
  if (!matrix || !eyes) return null;
  const left = eyes.find((item) => item.categoryName === "eyeBlinkLeft")?.score;
  const right = eyes.find((item) => item.categoryName === "eyeBlinkRight")?.score;
  const yaw = Math.atan2(matrix[2], matrix[10]);
  const pitch = Math.atan2(matrix[6], Math.hypot(matrix[2], matrix[10]));
  if (![yaw, pitch, left, right].every(Number.isFinite)) return null;
  const landmarks = result.faceLandmarks?.[0];
  return { yaw, pitch, left, right,
    leftOpening: eyeOpening(landmarks, LEFT_EYE, aspect),
    rightOpening: eyeOpening(landmarks, RIGHT_EYE, aspect),
  };
}

export function fitHeadDirection(center, right, down) {
  const horizontal = { yaw: right.yaw - center.yaw, pitch: right.pitch - center.pitch };
  const vertical = { yaw: down.yaw - center.yaw, pitch: down.pitch - center.pitch };
  const determinant = horizontal.yaw * vertical.pitch - horizontal.pitch * vertical.yaw;
  if (![horizontal.yaw, vertical.pitch, determinant].every(Number.isFinite) ||
      Math.abs(horizontal.yaw) < 0.065 || Math.abs(vertical.pitch) < 0.065 ||
      Math.abs(determinant) < 0.35 * Math.abs(horizontal.yaw * vertical.pitch)) return null;

  // Map each sampled pose to its dot, removing cross-axis motion from head turns.
  return {
    openEyes: center,
    point(face) {
      const yaw = face.yaw - center.yaw;
      const pitch = face.pitch - center.pitch;
      const x = (yaw * vertical.pitch - pitch * vertical.yaw) / determinant;
      const y = (pitch * horizontal.yaw - yaw * horizontal.pitch) / determinant;
      return {
        x: clamp(HEAD_TARGETS[0].x + x * (HEAD_TARGETS[1].x - HEAD_TARGETS[0].x)),
        y: clamp(HEAD_TARGETS[0].y + y * (HEAD_TARGETS[2].y - HEAD_TARGETS[0].y)),
      };
    },
  };
}

export function createHeadPointer(direction, send, onCentered, onGesture, onEyes) {
  const baseline = { ...direction.openEyes };
  let lastEyes;
  let last;
  let smooth = createHandPointerSmoothing();
  let lastPoint;
  let openSeen = false;
  let closure;
  let previousBlink;
  let lastClickAt = -Infinity;

  function showEyes(state) {
    if (state === lastEyes) return;
    lastEyes = state;
    onEyes?.(state);
  }

  function reset() {
    showEyes("Face outside camera view");
    last = null;
    smooth = createHandPointerSmoothing();
    lastPoint = null;
    openSeen = false;
    closure = null;
    previousBlink = null;
  }

  function click(button, now, label) {
    previousBlink = null;
    if (now - lastClickAt < 420) return;
    lastClickAt = now;
    onGesture?.(label);
    send({ type: "click", button });
  }

  return (face, now) => {
    if (!face) {
      if (last != null && now - last > HEAD_FACE_GRACE_MS) reset();
      return;
    }
    if (last != null && now - last > HEAD_FACE_GRACE_MS) reset();
    last = now;

    const left = eyeClosure(face.left, face.leftOpening, baseline.left, baseline.leftOpening);
    const right = eyeClosure(face.right, face.rightOpening, baseline.right, baseline.rightOpening);
    const open = left <= OPEN && right <= OPEN;
    const leftClosed = left >= CLOSED;
    const rightClosed = right >= CLOSED;
    showEyes(leftClosed && rightClosed ? "Both eyes closed" : leftClosed ? "Left eye closed" : rightClosed ? "Right eye closed" : "Eyes visible");

    if (!openSeen) {
      const point = direction.point(face);
      if (open && Math.abs(point.x - HEAD_TARGETS[0].x) <= 0.08 && Math.abs(point.y - HEAD_TARGETS[0].y) <= 0.08) {
        openSeen = true;
        onCentered?.();
        lastPoint = smooth(point, now);
        send({ type: "move", ...lastPoint });
      }
      return;
    }
    if (!closure && (leftClosed || rightClosed)) closure = { start: now, leftFrames: 0, rightFrames: 0, leftPeak: 0, rightPeak: 0 };
    if (closure) {
      const reopened = (current, peak, frames) => current <= OPEN || (!frames && current < CLOSED) ||
        (current < 0.58 && peak - current >= 0.25);
      if (!reopened(left, closure.leftPeak, closure.leftFrames) || !reopened(right, closure.rightPeak, closure.rightFrames)) {
        if (leftClosed) closure.leftFrames++;
        if (rightClosed) closure.rightFrames++;
        closure.leftPeak = Math.max(closure.leftPeak, left);
        closure.rightPeak = Math.max(closure.rightPeak, right);
        return; // Freeze movement until the winking or blinking lids reopen.
      }

      const { start, leftFrames, rightFrames, leftPeak, rightPeak } = closure;
      closure = null;
      const duration = now - start;
      const strength = Math.max(leftPeak, rightPeak);
      const weaker = Math.min(leftPeak, rightPeak);
      const bilateral = leftFrames && rightFrames && weaker >= strength * 0.72;
      if (bilateral && duration >= 35 && duration <= 550) {
        const gap = previousBlink == null ? Infinity : start - previousBlink;
        if (gap >= 40 && gap <= MAX_DOUBLE_GAP_MS) click("left", now, "Double blink recognized");
        else previousBlink = now;
      } else if (!bilateral && duration >= 35 && duration <= 950 && strength - weaker >= 0.20) {
        const frames = leftPeak > rightPeak ? leftFrames : rightFrames;
        if (frames >= 2 || (strength >= 0.72 && weaker < CLOSED)) {
          if (leftPeak > rightPeak) click("left", now, "Left wink recognized");
          else click("right", now, "Right wink recognized");
        } else previousBlink = null;
      } else previousBlink = null;
      return;
    }

    // Slowly follow a sustained change in open-lid geometry as the user changes head angle.
    if (face.left < 0.34 && face.right < 0.34 && left < 0.45 && right < 0.45) {
      for (const key of ["leftOpening", "rightOpening"]) {
        if (baseline[key] > 0 && face[key] > 0) baseline[key] += (face[key] - baseline[key]) * 0.025;
      }
    }
    if (!open) return;
    const point = smooth(direction.point(face), now);
    if (point.x !== lastPoint?.x || point.y !== lastPoint?.y) {
      lastPoint = point;
      send({ type: "move", ...point });
    }
  };
}
