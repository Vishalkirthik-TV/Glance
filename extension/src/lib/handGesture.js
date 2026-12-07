import { createHandPointerSmoothing } from "./handPointerSmoothing.js";

const TRACKING_GRACE_MS = 120;

function straightFinger(joints, start) {
  const [base, knuckle, , tip] = joints.slice(start, start + 4);
  const bx = knuckle.x - base.x, by = knuckle.y - base.y, bz = knuckle.z - base.z;
  const tx = tip.x - knuckle.x, ty = tip.y - knuckle.y, tz = tip.z - knuckle.z;
  const length = Math.hypot(bx, by, bz) * Math.hypot(tx, ty, tz);
  return length > 0 && (bx * tx + by * ty + bz * tz) / length > 0.76;
}

function readHand(result) {
  const category = result.gestures[0]?.[0];
  if (category?.categoryName === "Open_Palm" && category.score >= 0.62) return { scroll: 1 };
  const landmarks = result.landmarks[0];
  const tip = landmarks?.[8];
  if (!tip || !Number.isFinite(tip.x) || !Number.isFinite(tip.y)) return {};
  const joints = result.worldLandmarks?.[0] || landmarks;
  const extended = joints.length >= 21 ? [5, 9, 13, 17].map((start) => straightFinger(joints, start)) : [];
  const [index, middle, ring, pinky] = extended;
  const pointing = index && [middle, ring, pinky].filter(Boolean).length <= 1;
  if (pointing || (category?.categoryName === "Pointing_Up" && category.score >= 0.54)) return { tip };
  if (!index && !middle && !ring && pinky && !straightFinger(joints, 1)) return { scroll: -1 };
  return {};
}

export function createHandGesture(emit, mapPoint) {
  let smooth;
  let lastPointAt = 0;
  let trackingPaused = false;
  let edge = 0, edgeSince = 0;
  let scrollDirection = 0, scrollSince = 0, lastScrollFrame = 0;

  function clearPointer() {
    if (!smooth) return;
    smooth = null;
    trackingPaused = false;
    edge = 0;
    emit({ type: "clear" });
  }

  return (result, now) => {
    const { tip, scroll } = readHand(result);
    if (scroll) {
      clearPointer();
      if (scroll !== scrollDirection || now - lastScrollFrame > 200) {
        scrollDirection = scroll;
        scrollSince = now;
      }
      lastScrollFrame = now;
      if (now - scrollSince >= 300) emit({ type: "scroll", direction: scroll });
      return;
    }
    scrollDirection = 0;
    if (tip) {
      smooth ??= createHandPointerSmoothing();
      lastPointAt = now;
      trackingPaused = false;
      const cursor = smooth(mapPoint(tip), now);
      emit({ type: "move", ...cursor });

      const direction = cursor.y < 0.018 ? -1 : cursor.y > 0.982 ? 1 : 0;
      if (direction !== edge) { edge = direction; edgeSince = now; }
      if (edge && now - edgeSince >= 800) emit({ type: "scroll", direction: edge, edge: true });
      return;
    }

    edge = 0;
    if (smooth && now - lastPointAt <= TRACKING_GRACE_MS) {
      if (!trackingPaused) emit({ type: "pause" });
      trackingPaused = true;
    } else clearPointer();
  };
}
