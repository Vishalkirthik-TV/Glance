const CONTROLS = "a[href], button, input, select, textarea, label, summary, [role=button], [role=link], [role=tab], [role=menuitem], [contenteditable=true], [onclick], [tabindex]:not([tabindex=\"-1\"])";
const BLOCKED = ":disabled, [aria-disabled=true], [inert]";
const TARGET_NEIGHBORS = [[0,-1],[0,1],[-1,0],[1,0],[-0.7,-0.7],[0.7,-0.7],[-0.7,0.7],[0.7,0.7]];
const EDGE_WIDTH_PX = 24;
const EDGE_HOLD_MS = 420;
const EDGE_SCROLL_PX_PER_SECOND = 320;
const clamp = (value) => Math.max(0, Math.min(1, value));

function pageElement(host, x, y) {
  let element = document.elementsFromPoint(x, y).find((candidate) => candidate !== host);
  while (element?.shadowRoot) {
    const root = element.shadowRoot;
    const inside = root.elementFromPoint(x, y);
    if (!inside || inside === element || !root.contains(inside)) break;
    element = inside;
  }
  if (!element || element.matches("iframe, frame")) return null;
  return element;
}

function findControl(host, x, y, element = pageElement(host, x, y)) {
  if (!element || element.closest(BLOCKED)) return null;
  const exact = element.closest(CONTROLS);
  if (exact) return exact;
  // Probe only the visible area immediately around the dot; never click through a disabled element or a frame.
  for (const radius of [8, 16, 24]) {
    for (const [dx, dy] of TARGET_NEIGHBORS) {
      const near = pageElement(host, x + dx * radius, y + dy * radius)?.closest(CONTROLS);
      if (near && !near.closest(BLOCKED)) return near;
    }
  }
  return null;
}

function targetName(element) {
  return (element.getAttribute("aria-label") || element.innerText || element.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 65);
}

export function connectWebHeadPointer(host, shadow) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "glance-web-head-pointer") return;
    const cursor = document.createElement("div");
    cursor.style.cssText = "position:fixed;top:0;left:0;width:19px;height:19px;border-radius:50%;box-sizing:border-box;border:2px solid white;background:#6b49ac;box-shadow:0 0 0 2px #3c2573;pointer-events:none;display:none;transition:transform 38ms linear";
    const guide = document.createElement("div");
    guide.setAttribute("aria-hidden", "true");
    guide.style.cssText = "position:fixed;inset:0;background:rgba(247,246,243,.91);pointer-events:none;display:none";
    const dot = document.createElement("div");
    dot.style.cssText = "position:absolute;width:26px;height:26px;border:2px solid white;border-radius:50%;box-shadow:0 0 0 1px #171717;transform:translate(-50%,-50%);transition:left 210ms ease-out,top 210ms ease-out";
    const caption = document.createElement("div");
    caption.style.cssText = "position:absolute;bottom:26px;left:50%;transform:translateX(-50%);font:500 15px system-ui;color:#171717;background:white;padding:8px 14px;border-radius:8px;white-space:nowrap";
    guide.append(dot, caption);
    const outline = document.createElement("div");
    outline.style.cssText = "position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:2px solid #6b49ac;border-radius:8px;box-shadow:0 0 0 1px white";
    const edgeGlow = document.createElement("div");
    edgeGlow.setAttribute("aria-hidden", "true");
    edgeGlow.style.cssText = "position:fixed;left:0;right:0;height:42px;display:none;pointer-events:none;text-align:center;color:#3c2573;text-shadow:0 0 6px white,0 0 14px white;font:600 12px/24px system-ui";
    shadow.append(edgeGlow, outline, cursor, guide);
    let posX = 0.5, posY = 0.5;
    let expiry;
    let highlightFrame;
    let edgeFrame;
    let edgeDirection = 0;
    let edgeEnteredAt = 0;
    let lastScrollFrame = 0;
    let edgeScrolling = false;

    function stopEdgeScroll() {
      cancelAnimationFrame(edgeFrame);
      edgeDirection = 0;
      edgeScrolling = false;
      edgeGlow.style.display = "none";
    }

    function scrollFrame(now) {
      if (!edgeDirection || document.hidden) { stopEdgeScroll(); return; }
      if (now - edgeEnteredAt >= EDGE_HOLD_MS) {
        edgeScrolling = true;
        outline.style.display = "none";
        const seconds = Math.min(50, now - lastScrollFrame) / 1000;
        window.scrollBy({ top: edgeDirection * EDGE_SCROLL_PX_PER_SECOND * seconds, behavior: "instant" });
      }
      lastScrollFrame = now;
      edgeFrame = requestAnimationFrame(scrollFrame);
    }

    function updateEdgeScroll() {
      const height = viewport().clientHeight;
      const inset = Math.min(EDGE_WIDTH_PX, height * 0.06);
      const y = posY * height;
      // The top edge reveals content below; the bottom edge returns toward earlier content.
      const direction = y <= inset ? 1 : y >= height - inset ? -1 : 0;
      if (direction === edgeDirection) return;
      stopEdgeScroll();
      if (!direction) return;
      edgeDirection = direction;
      edgeEnteredAt = lastScrollFrame = performance.now();
      const top = direction === 1;
      edgeGlow.textContent = top ? "↓ Scroll down" : "↑ Scroll up";
      Object.assign(edgeGlow.style, {
        display: "block", top: top ? "0" : "auto", bottom: top ? "auto" : "0",
        paddingTop: top ? "0" : "18px", boxSizing: "border-box",
        background: "linear-gradient(to " + (top ? "bottom" : "top") + ",rgba(107,73,172,.46),transparent)",
      });
      edgeFrame = requestAnimationFrame(scrollFrame);
    }

    function pause() {
      clearTimeout(expiry);
      cancelAnimationFrame(highlightFrame);
      stopEdgeScroll();
      cursor.style.display = "none";
      outline.style.display = "none";
      guide.style.display = "none";
    }
    function viewport() {
      return document.compatMode === "BackCompat" ? document.body : document.documentElement;
    }
    function position() {
      const { clientWidth, clientHeight } = viewport();
      return [posX * Math.max(0, clientWidth - 1), posY * Math.max(0, clientHeight - 1)];
    }
    function cursorCenter() {
      const bounds = cursor.getBoundingClientRect();
      return [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2];
    }
    function showTarget() {
      if (edgeScrolling) return;
      const control = findControl(host, ...cursorCenter());
      const rect = control?.getBoundingClientRect();
      outline.style.display = rect ? "block" : "none";
      if (rect) Object.assign(outline.style, {left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"});
    }
    function report(message) {
      try { port.postMessage({ type: "click-result", message }); } catch { /* Page disconnected. */ }
    }
    function render() {
      guide.style.display = "none";
      const [x, y] = position();
      cursor.style.transform = "translate3d(" + x + "px," + y + "px,0) translate(-50%,-50%)";
      cursor.style.display = "block";
      updateEdgeScroll();
      cancelAnimationFrame(highlightFrame);
      highlightFrame = requestAnimationFrame(showTarget);
      clearTimeout(expiry);
      expiry = setTimeout(pause, 400);
    }
    document.addEventListener("visibilitychange", pause);
    port.onMessage.addListener((event) => {
      if (document.hidden || event.type === "pause") { pause(); return; }
      if (event.type === "calibrate") {
        const { target, progress } = event;
        if (![target?.x, target?.y, progress].every(Number.isFinite)) return;
        pause();
        guide.style.display = "block";
        Object.assign(dot.style, {
          left: clamp(target.x) * 100 + "%", top: clamp(target.y) * 100 + "%",
          background: "radial-gradient(circle closest-side,#171717 61%,transparent 65%),conic-gradient(#171717 " + clamp(progress) * 100 + "%,#e0ded8 0)",
        });
        caption.textContent = event.center ? "Face the center dot" : "Face the dot and hold";
        return;
      }
      if (event.type === "presence") { render(); return; }
      if (event.type === "move") {
        if (![event.x, event.y].every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1)) return;
        posX = event.x;
        posY = event.y;
        render();
        return;
      }
      if (event.type !== "click" || cursor.style.display === "none" || host.style.visibility === "hidden") return;
      if (event.button !== "left" && event.button !== "right") return;
      if (edgeScrolling) { report("Move away from the edge to click."); return; }
      const [x, y] = cursorCenter();
      const element = pageElement(host, x, y);
      const control = findControl(host, x, y, element);
      const target = event.button === "right" ? element : control;
      if (!target?.isConnected || target.closest(BLOCKED)) { report("No clickable target at the pointer."); return; }
      const name = targetName(control || target);
      if (event.button === "right") {
        const handled = !target.dispatchEvent(new MouseEvent("contextmenu", {
          bubbles: true, cancelable: true, composed: true, button: 2, clientX: x, clientY: y,
        }));
        report(handled ? "Site context menu requested." : "Right-click sent to the webpage.");
        return;
      }
      if (target.matches("input, textarea, [contenteditable=true]")) target.focus?.({ preventScroll: true });
      if (typeof target.click === "function") target.click();
      else target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }));
      report(name ? "Click sent to " + name + "." : "Click sent to the highlighted control.");
    });
    port.onDisconnect.addListener(() => {
      pause();
      document.removeEventListener("visibilitychange", pause);
      cursor.remove();
      outline.remove();
      guide.remove();
      edgeGlow.remove();
    });
  });
}
