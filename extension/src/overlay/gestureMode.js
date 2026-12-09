import { GESTURE_TIMEOUT_MS } from "../lib/gestureMode.js";

const CLICK_TARGETS = "a[href], button, input, select, textarea, label, summary, [role=button], [role=link], [role=tab], [role=menuitem]";

function elementAt(host, { x, y }) {
  let target = document.elementsFromPoint(x, y).find((element) => element !== host);
  while (target?.shadowRoot) {
    const child = target.shadowRoot.elementFromPoint(x, y);
    if (!child || child === target || !target.shadowRoot.contains(child)) break;
    target = child;
  }
  return !target || target.matches("html, body") ? null : target;
}

function interactiveAt(host, point, allowFrame = false) {
  const target = elementAt(host, point);
  if (target?.closest(":disabled, [aria-disabled=true], [inert]") || (!allowFrame && target?.matches("iframe, frame"))) return null;
  return target;
}

function scrollableAt(element, delta) {
  for (let target = element; target && target !== document.scrollingElement; target = target.parentElement ?? target.getRootNode().host) {
    const hasRoom = delta < 0 ? target.scrollTop > 0 : target.scrollTop + target.clientHeight < target.scrollHeight - 1;
    if (hasRoom && /^(auto|scroll|overlay)$/.test(getComputedStyle(target).overflowY)) {
      return target;
    }
  }
  return null;
}

export function connectGestureMode(host, shadow, isCovered) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "glance-gesture-mode") return;
    const cursor = document.createElement("div");
    cursor.className = "gesture-cursor";
    cursor.hidden = true;
    cursor.setAttribute("aria-hidden", "true");
    shadow.append(cursor);

    let point;
    let aimedElement;
    let aimedControl;
    let grabbed;
    let expiry;

    function reply(message) {
      try { port.postMessage(message); } catch { /* Page navigation closed the port. */ }
    }

    function mouseOptions(buttons, button = 0) {
      return { bubbles: true, cancelable: true, composed: true, view: window, clientX: point.x, clientY: point.y, buttons, button };
    }

    function dispatchPair(target, phase, buttons) {
      const options = mouseOptions(buttons, phase === "move" ? -1 : 0);
      target.dispatchEvent(new PointerEvent("pointer" + phase, { ...options, pointerType: "mouse", pointerId: 1000, isPrimary: true }));
      target.dispatchEvent(new MouseEvent("mouse" + phase, { ...options, button: 0 }));
    }

    function endDrag() {
      if (!grabbed) return;
      grabbed = null;
      reply({ type: "gesture-drag-end" });
      cursor.dataset.state = "point";
    }

    function clear() {
      clearTimeout(expiry);
      endDrag();
      point = null;
      aimedElement = aimedControl = null;
      cursor.hidden = true;
    }

    function viewportPoint({ x, y }) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const viewport = document.compatMode === "BackCompat" ? document.body : document.documentElement;
      return {
        x: Math.max(0, Math.min(viewport.clientWidth - 1, x * viewport.clientWidth)),
        y: Math.max(0, Math.min(viewport.clientHeight - 1, y * viewport.clientHeight)),
      };
    }

    function showCursor({ x, y }, state) {
      cursor.hidden = false;
      cursor.dataset.state = state;
      cursor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
    }

    function move(event, state) {
      const position = viewportPoint(event);
      if (!position) return false;
      point = position;
      showCursor(point, state);
      return true;
    }

    document.addEventListener("visibilitychange", clear);
    port.onMessage.addListener((event) => {
      if (document.hidden || host.style.visibility === "hidden" || isCovered() || event.type === "clear") { clear(); return; }
      clearTimeout(expiry);
      expiry = setTimeout(clear, GESTURE_TIMEOUT_MS);

      if (event.type === "move" && move(event, "point")) {
        aimedElement = interactiveAt(host, point, true);
        const frame = aimedElement?.matches("iframe, frame");
        aimedControl = frame ? null : aimedElement?.closest(CLICK_TARGETS) ?? aimedElement;
        if (aimedControl) dispatchPair(aimedElement, "move", 0);
      } else if (event.type === "click") {
        const current = point ? interactiveAt(host, point) : null;
        const target = current?.closest(CLICK_TARGETS) ?? current;
        if (!target || target !== aimedControl || grabbed) { reply({ type: "gesture-click", sent: false }); return; }
        cursor.dataset.state = "click";
        if (target.matches(CLICK_TARGETS)) target.focus?.({ preventScroll: true });
        if (target.isConnected) {
          dispatchPair(target, "down", 1);
          dispatchPair(target.isConnected ? target : document, "up", 0);
        }
        const sent = target.isConnected;
        if (sent) target.dispatchEvent(new MouseEvent("click", { ...mouseOptions(0), detail: 1 }));
        reply({ type: "gesture-click", sent });
      } else if (event.type === "drag-start" && point && !grabbed) {
        if (!aimedElement || interactiveAt(host, point, true) !== aimedElement) {
          reply({ type: "gesture-drag-missed" });
          return;
        }
        grabbed = aimedElement;
        cursor.dataset.state = "grab";
        reply({ type: "gesture-drag-start", ...point });
      } else if (event.type === "drag-move" && grabbed) {
        if (!grabbed.isConnected) endDrag();
        else if (move(event, "grab")) reply({ type: "gesture-drag-move", ...point });
      } else if (event.type === "drag-end") {
        endDrag();
      } else if (event.type === "scroll" && !grabbed && Number.isFinite(event.delta)) {
        const delta = Math.max(-30, Math.min(30, event.delta));
        const fist = viewportPoint(event);
        const aimedScroller = point && scrollableAt(elementAt(host, point), delta);
        const target = aimedScroller || (fist && scrollableAt(elementAt(host, fist), delta)) || window;
        const scrollPoint = aimedScroller ? point : fist ?? point;
        if (scrollPoint) showCursor(scrollPoint, "scroll");
        target.scrollBy({ top: delta, behavior: "instant" });
        aimedElement = aimedControl = null;
      }
    });
    port.onDisconnect.addListener(() => {
      document.removeEventListener("visibilitychange", clear);
      clear();
      cursor.remove();
    });
    reply({ type: "gesture-ready" });
  });
}
