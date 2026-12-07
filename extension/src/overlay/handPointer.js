const DWELL_MS = 850;
const FRAME_TIMEOUT_MS = 300;
const AIM_RADIUS_PX = 22;

const TARGETS = "a[href], button, input, select, textarea, label, summary, [role=button], [role=link], [role=tab], [role=menuitem], [onclick], [contenteditable=true], [tabindex]";

function hitTarget(document, host, x, y) {
  let element = document.elementsFromPoint(x, y).find((candidate) => candidate !== host);
  while (element?.shadowRoot) {
    const inside = element.shadowRoot.elementFromPoint(x, y);
    if (!inside || inside === element || !element.shadowRoot.contains(inside)) break;
    element = inside;
  }
  if (!element || element.matches("html, body, iframe, frame")) return null;
  const target = element.closest(TARGETS) || (getComputedStyle(element).cursor === "pointer" ? element : null);
  return target?.closest(":disabled, [aria-disabled=true], [inert]") ? null : target;
}

export function createHandDwell() {
  let aim;
  let completed;
  let paused = false;
  return {
    reset() { aim = null; completed = null; paused = false; },
    pause() { paused = true; },
    update(target, x, y, now) {
      const wasPaused = paused;
      paused = false;
      if (completed && Math.hypot(x - completed.x, y - completed.y) <= AIM_RADIUS_PX) {
        return { progress: target === completed.target ? 1 : 0 };
      }
      completed = null;
      if (!target) { aim = null; return { progress: 0 }; }
      if (!aim || target !== aim.target || now - aim.last > FRAME_TIMEOUT_MS || Math.hypot(x - aim.x, y - aim.y) > AIM_RADIUS_PX) {
        aim = { target, x, y, start: now, last: now };
      } else if (wasPaused) aim.start += now - aim.last;
      aim.last = now;
      const progress = Math.min(1, (now - aim.start) / DWELL_MS);
      if (progress < 1) return { progress };
      completed = { target, x, y };
      aim = null;
      return { progress, click: true };
    },
  };
}

export function connectHandPointer(host, shadow) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "glance-hand-pointer") return;
    const cursor = document.createElement("div");
    const outline = document.createElement("div");
    const calibration = document.createElement("div");
    cursor.style.cssText = "position:fixed;width:28px;height:28px;box-sizing:border-box;border:1px solid white;border-radius:50%;background:#d5eef2;box-shadow:0 0 0 2px #124452;left:0;top:0;transition:transform 55ms linear;pointer-events:none;display:none";
    outline.style.cssText = "position:fixed;border:2px solid #157995;border-radius:6px;box-shadow:0 0 0 1px white;box-sizing:border-box;pointer-events:none;display:none";
    calibration.style.cssText = "position:fixed;width:34px;height:34px;box-sizing:border-box;border:2px solid white;border-radius:50%;box-shadow:0 0 0 2px #124452;pointer-events:none;display:none";
    shadow.append(outline, cursor, calibration);
    let target;
    let expiry;
    const dwell = createHandDwell();
    const clear = () => {
      clearTimeout(expiry);
      target = null;
      dwell.reset();
      cursor.style.display = "none";
      outline.style.display = "none";
      calibration.style.display = "none";
    };
    document.addEventListener("visibilitychange", clear);
    port.onMessage.addListener((message) => {
      if (document.hidden || message.type === "clear") { clear(); return; }
      if (message.type === "pause") { dwell.pause(); return; }
      if (message.type === "calibrate") {
        const top = message.corner.startsWith("top");
        const left = message.corner.endsWith("left");
        const progress = Math.min(1, Math.max(0, message.progress || 0));
        Object.assign(calibration.style, {
          display: "block", top: top ? "16px" : "auto", bottom: top ? "auto" : "16px",
          left: left ? "16px" : "auto", right: left ? "auto" : "16px",
          background: "conic-gradient(#157995 " + progress * 100 + "%, #d5eef2 0)",
        });
      } else if (message.type === "move") {
        calibration.style.display = "none";
        if (!Number.isFinite(message.x) || !Number.isFinite(message.y)) return;
        const viewport = document.compatMode === "BackCompat" ? document.body : document.documentElement;
        const { clientWidth, clientHeight } = viewport;
        const x = Math.min(clientWidth - 1, Math.max(0, message.x * clientWidth));
        const y = Math.min(clientHeight - 1, Math.max(0, message.y * clientHeight));
        target = hitTarget(document, host, x, y);
        const { progress, click } = dwell.update(target, x, y, performance.now());
        Object.assign(cursor.style, {
          display: "block", transform: "translate3d(" + x + "px," + y + "px,0) translate(-50%,-50%)",
          background: "radial-gradient(circle closest-side, #157995 47%, white 49% 57%, transparent 59%), conic-gradient(#157995 " + progress * 100 + "%, #d5eef2 0)",
        });
        const rect = target?.getBoundingClientRect();
        outline.style.display = rect ? "block" : "none";
        if (rect) Object.assign(outline.style, { left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px" });
        clearTimeout(expiry);
        expiry = setTimeout(clear, FRAME_TIMEOUT_MS);
        if (!click || !target.isConnected || hitTarget(document, host, x, y) !== target) return;
        if (target.matches(TARGETS)) target.focus?.({ preventScroll: true });
        if (typeof target.click === "function") target.click();
        else target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }));
      } else if (message.type === "scroll" && (message.direction === 1 || message.direction === -1)) {
        if (message.edge && target) return;
        dwell.reset();
        window.scrollBy({ top: message.direction * 18, behavior: "instant" });
      }
    });
    port.onDisconnect.addListener(() => {
      document.removeEventListener("visibilitychange", clear);
      clear();
      cursor.remove();
      outline.remove();
      calibration.remove();
    });
  });
}
