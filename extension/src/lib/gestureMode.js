const POSE_HOLD_MS = 75;
const HAND_LOSS_GRACE_MS = 155;
const AIM_GRACE_MS = 350;
const DRAG_AIM_GRACE_MS = 550;
const SCROLL_START_OFFSET = .045;
const SCROLL_STOP_OFFSET = .025;
export const GESTURE_TIMEOUT_MS = 350;

const clamp = (value) => Math.max(0, Math.min(1, value));
const valid = (point) => Number.isFinite(point?.x) && Number.isFinite(point?.y);
const distance = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const spatialDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const toViewport = ({ x, y }) => ({ x: clamp((.86 - x) / .72), y: clamp((y - .14) / .72) });

function isCurled(joints, base) {
  const [knuckle, middle, last, tip] = joints.slice(base, base + 4);
  const length = spatialDistance(knuckle, middle) + spatialDistance(middle, last) + spatialDistance(last, tip);
  return length > 0 && spatialDistance(knuckle, tip) < .85 * length;
}

function readPose(landmarks, aspect, pinching, world) {
  if (!landmarks || landmarks.length < 21 || !landmarks.every(valid)) return null;
  const wrist = landmarks[0], thumb = landmarks[4], tip = landmarks[8], palm = landmarks[9];
  const scale = distance(wrist, palm, aspect);
  if (scale < .025) return null;
  // Compare each fingertip to its middle joint using the palm as a scale reference.
  const fingers = [5, 9, 13, 17].map((base) => {
    const middle = landmarks[base + 1], end = landmarks[base + 3];
    return distance(wrist, end, aspect) - distance(wrist, middle, aspect) > scale * .14;
  });
  const compact = !fingers.some(Boolean) && distance(palm, tip, aspect) < scale * .60;
  const curled = world?.length >= 21 ? [5, 9, 13, 17].map((base) => isCurled(world, base)) : [];
  const fist = compact || (!fingers[0] && curled[0] && curled.filter(Boolean).length >= 3);
  if (fist) return { pose: "scroll", palm: toViewport(palm) };
  if (distance(thumb, tip, aspect) / scale < (pinching ? .56 : .39)) {
    return { pose: "pinch" };
  }
  if (fingers.every(Boolean)) return { pose: "grab", palm: toViewport(palm) };
  return { pose: "point", tip: toViewport(tip) };
}

// A critically damped spring keeps the cursor steady without overshooting its target.
function createCursorSpring() {
  const spring = 26;
  let previousTime;
  const axes = [{ position: 0, velocity: 0 }, { position: 0, velocity: 0 }];
  return (point, now) => {
    const elapsed = (now - previousTime) / 1000;
    previousTime = now;
    const [x, y] = [point.x, point.y].map((target, index) => {
      const axis = axes[index];
      if (!Number.isFinite(elapsed) || elapsed > .25) {
        axis.position = target;
        axis.velocity = 0;
      } else {
        const offset = axis.position - target;
        const impulse = axis.velocity + spring * offset;
        const decay = Math.exp(-spring * elapsed);
        axis.position = target + (offset + impulse * elapsed) * decay;
        axis.velocity = (axis.velocity - spring * impulse * elapsed) * decay;
      }
      return clamp(axis.position);
    });
    return { x, y };
  };
}

export function createGestureMode(emit, onPose = () => {}) {
  let smooth = createCursorSpring();
  let aim = null;
  let aimedAt = -Infinity;
  let lastHandAt = -Infinity;
  let candidate;
  let candidateSince;
  let clicked = false;
  let dragging;
  let reportedPose;
  let scrollDirection = 0;

  function report(label) {
    if (label === reportedPose) return;
    reportedPose = label;
    onPose(label);
  }

  function releaseDrag() {
    if (!dragging) return;
    dragging = null;
    aim = null;
    smooth = createCursorSpring();
    emit({ type: "drag-end" });
  }

  return (landmarks, now, aspect = 4 / 3, world) => {
    const hand = readPose(landmarks, aspect || 4 / 3, candidate === "pinch" || clicked, world);
    // Keep the last aim across a brief occlusion while the fingertips meet.
    if (!hand && now - lastHandAt < HAND_LOSS_GRACE_MS) return;
    if (!hand || now - lastHandAt > GESTURE_TIMEOUT_MS) {
      releaseDrag();
      if (candidate) emit({ type: "clear" });
      candidate = null;
      scrollDirection = 0;
      smooth = createCursorSpring();
      aim = null;
    }
    if (!hand) { report("none"); return; }
    lastHandAt = now;

    const { pose, tip, palm } = hand;
    if (pose !== candidate) {
      candidate = pose;
      candidateSince = now;
      scrollDirection = 0;
    }
    const stable = now - candidateSince >= POSE_HOLD_MS;
    if (pose !== "scroll" || !stable) report(pose);
    // A single noisy frame must not rearm a held pinch or release a drag.
    if (stable && pose !== "pinch") clicked = false;
    if (stable && pose !== "grab") releaseDrag();
    if (dragging && pose !== "grab") return;

    if (pose === "point" && !clicked) {
      aim = smooth(tip, now);
      aimedAt = now;
      emit({ type: "move", ...aim });
    } else if (stable && pose === "pinch" && !clicked) {
      clicked = true;
      if (aim && now - aimedAt <= AIM_GRACE_MS) emit({ type: "click" });
    } else if (pose === "grab") {
      if (!dragging) {
        if (!aim || now - aimedAt > DRAG_AIM_GRACE_MS) return;
        if (!stable) { emit({ type: "drag-aim" }); return; }
        dragging = { x: aim.x - palm.x, y: aim.y - palm.y };
        smooth = createCursorSpring();
        smooth(aim, now);
        emit({ type: "drag-start" });
      }
      const point = smooth({ x: clamp(palm.x + dragging.x), y: clamp(palm.y + dragging.y) }, now);
      emit({ type: "drag-move", ...point });
    } else if (stable && pose === "scroll") {
      const offset = palm.y - .5;
      const magnitude = Math.abs(offset);
      const direction = Math.sign(offset);
      if (magnitude >= SCROLL_START_OFFSET) scrollDirection = direction;
      else if (magnitude <= SCROLL_STOP_OFFSET || direction !== scrollDirection) scrollDirection = 0;
      report(scrollDirection < 0 ? "scroll-up" : scrollDirection > 0 ? "scroll-down" : "scroll");
      if (scrollDirection) {
        const delta = scrollDirection * (4 + (magnitude - SCROLL_STOP_OFFSET) * 48);
        emit({ type: "scroll", delta, ...palm });
      }
    }
  };
}
