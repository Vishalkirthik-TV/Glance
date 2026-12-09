import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createGestureMode } from "../src/lib/gestureMode.js";

function frame(pose, { x = .5, y = .5, thumbOffset } = {}) {
  const points = Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  const palmY = pose === "fist" ? y : y + .13;
  points[0].y = palmY + .17;
  for (const base of [5, 9, 13, 17]) {
    points[base].y = palmY;
    points[base + 1].y = palmY - .03;
    points[base + 2].y = palmY - .02;
    points[base + 3].y = pose === "open" || (base === 5 && pose !== "fist") ? y : palmY + .02;
  }
  points[4] = { x: x + (thumbOffset ?? (pose === "pinch" ? .02 : .14)), y: points[8].y, z: 0 };
  return points;
}

function fixture() {
  const events = [];
  const poses = [];
  const recognize = createGestureMode((event) => events.push(event), (pose) => poses.push(pose));
  const hold = (result, ...times) => times.forEach((time) => recognize(result, time));
  return { events, poses, hold, recognize };
}

test("pinching clicks once at the last aim and needs a deliberate release", () => {
  const { events, hold } = fixture();
  const point = frame("point");
  const pinch = frame("pinch", { x: .75 });

  hold(pinch, 0, 50, 100);
  assert.deepEqual(events, []);
  hold(point, 150, 200, 250);
  hold(undefined, 300);
  hold(pinch, 350, 400, 450);
  assert.deepEqual(events.map(({ type }) => type), ["move", "click"]);

  hold(point, 500);
  hold(frame("pinch", { thumbOffset: .065 }), 550, 600, 650);
  assert.equal(events.filter(({ type }) => type === "click").length, 1);
  hold(point, 700, 750, 800);
  hold(pinch, 850, 900, 950);
  assert.equal(events.filter(({ type }) => type === "click").length, 2);
});

test("a grab preserves the aim while transitioning to the palm and releases on loss", () => {
  const { events, hold } = fixture();
  hold(frame("point", { x: .3, y: .5 }), 0, 50);
  hold(frame("open", { x: .55 }), 100, 150, 200);
  const start = events.findIndex(({ type }) => type === "drag-start");
  assert.ok(start >= 0);
  assert.equal(events[start + 1].x, events[0].x);
  hold(frame("open", { x: .45 }), 250, 300, 350, 400);
  assert.ok(events.at(-1).x > events[start + 1].x);
  hold(undefined, 450, 600);
  assert.deepEqual(events.slice(-2).map(({ type }) => type), ["drag-end", "clear"]);
});

test("a small fist movement scrolls in either direction with a neutral center", () => {
  const { events, poses, hold } = fixture();
  hold(frame("fist", { y: .46 }), 0, 50);
  assert.deepEqual(events, []);
  hold(frame("fist", { y: .46 }), 100);
  assert.ok(events.at(-1).delta < 0);
  assert.equal(poses.at(-1), "scroll-up");
  hold(frame("fist"), 150, 200);
  assert.equal(events.length, 1);
  assert.equal(poses.at(-1), "scroll");
  hold(frame("fist", { y: .54 }), 250);
  assert.ok(events.at(-1).delta > 0);
  assert.ok(events.at(-1).y > .5);
  assert.equal(poses.at(-1), "scroll-down");
});

test("a fist takes over from a pinch even when the thumb stays near the index fingertip", () => {
  const { events, hold } = fixture();
  hold(frame("point"), 0, 50, 100);
  hold(frame("pinch"), 150, 200, 250);
  assert.equal(events.at(-1).type, "click");
  hold(frame("fist", { y: .57, thumbOffset: .055 }), 300, 350, 400);
  assert.equal(events.at(-1).type, "scroll");
  assert.ok(events.at(-1).delta > 0);
});

test("3D curls recognize a fist when the fingertip projects outside the palm", () => {
  const { events, recognize } = fixture();
  const points = frame("fist", { y: .58 });
  points[8].x += .12;
  const world = frame("fist");
  const curl = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: -.03, z: 0 },
    { x: 0, y: -.025, z: .025 },
    { x: 0, y: -.006, z: .008 },
  ];
  for (const base of [5, 9, 13, 17]) world.splice(base, curl.length, ...curl);
  for (const time of [0, 50, 100]) recognize(points, time, 4 / 3, world);
  assert.equal(events.at(-1).type, "scroll");
});
