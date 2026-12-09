const drags = new Map();
const MIN_DRAG_DISTANCE = 6;

export async function releaseGestureDrag(tabId) {
  await drags.get(tabId)?.stop();
}

export function createGestureDrag(tabId, report, api = chrome.debugger) {
  const target = { tabId };
  let current;

  const mouse = (type, point, buttons, button = "left") => api.sendCommand(target, "Input.dispatchMouseEvent", {
    type, x: point.x, y: point.y, button, buttons, clickCount: 0,
  });
  const valid = (point) => Number.isFinite(point?.x) && Number.isFinite(point?.y);

  function stop() {
    if (!current) return;
    const session = current;
    session.stopped = true;
    session.wake?.();
    return session.done;
  }

  async function run(session) {
    let attached = false;
    let pressed = false;
    const detached = (source) => {
      if (source.tabId !== tabId) return;
      attached = false;
      report("unavailable");
      stop();
    };
    try {
      await api.attach(target, "1.3");
      attached = true;
      api.onDetach.addListener(detached);
      if (session.stopped) return;
      await mouse("mouseMoved", session.anchor, 0, "none");
      if (session.stopped) return;
      pressed = true;
      await mouse("mousePressed", session.anchor, 1);
      if (!session.stopped) report("dragging");

      while (!session.stopped) {
        const position = session.next;
        if (position) {
          session.next = null;
          session.last = position;
          await mouse("mouseMoved", position, 1);
        } else {
          await new Promise((ready) => { session.wake = ready; });
          session.wake = null;
        }
      }
    } catch {
      if (!session.stopped) report("unavailable");
    } finally {
      api.onDetach.removeListener(detached);
      if (pressed && attached) await mouse("mouseReleased", session.last, 0).catch(() => {});
      if (attached) await api.detach(target).catch(() => {});
      if (current === session) current = null;
      if (drags.get(tabId) === controller) drags.delete(tabId);
    }
  }

  const controller = {
    start(anchor) {
      if (current || drags.has(tabId) || !valid(anchor)) return;
      current = { anchor, last: anchor, next: null, stopped: false };
      drags.set(tabId, controller);
      report("ready");
    },
    move(point) {
      const session = current;
      if (!session || session.stopped || !valid(point)) return;
      session.next = point;
      if (session.done) {
        session.wake?.();
      } else if (Math.hypot(point.x - session.anchor.x, point.y - session.anchor.y) >= MIN_DRAG_DISTANCE) {
        session.done = run(session);
      }
    },
    stop() {
      const done = stop();
      if (!done && current) {
        current = null;
        if (drags.get(tabId) === controller) drags.delete(tabId);
      }
      return done;
    },
  };
  return controller;
}
