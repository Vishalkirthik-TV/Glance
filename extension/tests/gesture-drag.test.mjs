import assert from "node:assert/strict";
import { test } from "node:test";
import { createGestureDrag, releaseGestureDrag } from "../src/lib/gestureDrag.js";

function fixture(tabId) {
  const timeline = [];
  const states = [];
  let pressed;
  const press = new Promise((ready) => { pressed = ready; });
  const api = {
    onDetach: { addListener() {}, removeListener() {} },
    async attach() { timeline.push("attach"); },
    async detach() { timeline.push("detach"); },
    async sendCommand(_target, method, parameters) {
      assert.equal(method, "Input.dispatchMouseEvent");
      timeline.push(parameters);
      if (parameters.type === "mousePressed") pressed();
    },
  };
  return { api, timeline, states, press, drag: createGestureDrag(tabId, (state) => states.push(state), api) };
}

test("an open palm held still never presses the mouse or attaches Chrome", async () => {
  const { drag, timeline, states } = fixture(1);
  drag.start({ x: 25, y: 30 });
  drag.move({ x: 27, y: 32 });
  await drag.stop();
  assert.deepEqual(timeline, []);
  assert.deepEqual(states, ["ready"]);
});

test("a drag releases the pressed button and detaches before handing off the tab", async () => {
  const { drag, timeline, press } = fixture(2);
  drag.start({ x: 10, y: 20 });
  drag.move({ x: 30, y: 40 });
  await press;
  await new Promise(setImmediate);
  await releaseGestureDrag(2);
  assert.deepEqual(timeline.map((step) => step.type ?? step), [
    "attach", "mouseMoved", "mousePressed", "mouseMoved", "mouseReleased", "detach",
  ]);
  assert.deepEqual(timeline.at(-2), { type: "mouseReleased", x: 30, y: 40, button: "left", buttons: 0, clickCount: 0 });
});

test("a refused attachment leaves another Chrome session alone", async () => {
  const { api, drag, timeline, states } = fixture(3);
  api.attach = async () => { throw new Error("Already attached"); };
  drag.start({ x: 10, y: 20 });
  drag.move({ x: 30, y: 40 });
  await new Promise(setImmediate);
  assert.deepEqual(timeline, []);
  assert.deepEqual(states, ["ready", "unavailable"]);
});
