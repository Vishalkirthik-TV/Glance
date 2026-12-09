import { useEffect, useRef, useState } from "react";
import { createGestureMode } from "../lib/gestureMode.js";
import { createGestureDrag } from "../lib/gestureDrag.js";
import { ensureOverlay } from "../lib/page.js";

export function useGestureMode(tab) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("loading");
  const [cameraActive, setCameraActive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState("connecting");
  const [pose, setPose] = useState("none");
  const [cameraError, setCameraError] = useState("");
  const [clickStatus, setClickStatus] = useState("");
  const [dragStatus, setDragStatus] = useState("");
  const video = useRef(null);
  const controls = useRef(null);
  const tabId = tab?.id;
  const tabUrl = tab?.url;

  useEffect(() => {
    if (!enabled) return;
    const cameraPage = chrome.runtime.getURL("gesture-camera.html");
    const onGrant = (event, sender) => {
      if (event?.type !== "gesture-camera-granted" || sender.url !== cameraPage) return;
      setCameraActive(false);
      setStatus("loading");
      setAttempt((count) => count + 1);
    };
    chrome.runtime.onMessage.addListener(onGrant);
    return () => chrome.runtime.onMessage.removeListener(onGrant);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const preview = createGestureMode(() => {}, setPose);
    import("../lib/gestureCamera.js").then(({ runGestureCamera }) => runGestureCamera({
      video: video.current,
      signal,
      onCameraChange: (active) => { if (!signal.aborted) setCameraActive(active); },
      onReady: () => { if (!signal.aborted) setStatus("ready"); },
      onFrame: (...frame) => (controls.current ?? preview)(...frame),
    })).catch((error) => {
      if (signal.aborted) return;
      setCameraError(error.message);
      setStatus(error.name === "NotAllowedError" ? "permission" : "error");
    });
    return () => controller.abort();
  }, [enabled, attempt]);

  useEffect(() => {
    if (!enabled || status !== "ready" || tabId == null) return;
    let cancelled = false;
    let connection;
    let retry;
    let acknowledgement;
    const drag = createGestureDrag(tabId, (state) => { if (!cancelled) setDragStatus(state); });
    setPage("connecting");
    setClickStatus("");
    setDragStatus("");
    async function connect() {
      try {
        if (!(await ensureOverlay(tabId))?.ok) throw new Error("Page overlay unavailable");
        if (cancelled) return;
        const port = chrome.tabs.connect(tabId, { name: "glance-gesture-mode", frameId: 0 });
        connection = port;
        port.onMessage.addListener((event) => {
          if (cancelled || connection !== port) return;
          if (event.type === "gesture-ready") {
            clearTimeout(acknowledgement);
            controls.current = createGestureMode((message) => {
              try { port.postMessage(message); } catch { /* Page navigation closed the port. */ }
            }, (label) => {
              setPose(label);
              if (label !== "pinch") setClickStatus("");
              if (label !== "grab") setDragStatus("");
            });
            setPage("ready");
          } else if (event.type === "gesture-click") {
            setClickStatus(event.sent ? "Click sent" : "Aim at a target, then pinch");
          } else if (event.type === "gesture-drag-start") {
            drag.start(event);
          } else if (event.type === "gesture-drag-move") {
            drag.move(event);
          } else if (event.type === "gesture-drag-end") {
            void drag.stop();
            setDragStatus("");
          } else if (event.type === "gesture-drag-missed") {
            setDragStatus("missed");
          }
        });
        port.onDisconnect.addListener(() => {
          if (cancelled || connection !== port) return;
          void chrome.runtime.lastError;
          clearTimeout(acknowledgement);
          controls.current = null;
          void drag.stop();
          setPage("unavailable");
          retry = setTimeout(connect, 350);
        });
        acknowledgement = setTimeout(() => setPage("unavailable"), 1000);
      } catch {
        if (!cancelled) setPage("unavailable");
      }
    }
    connect();
    return () => {
      cancelled = true;
      clearTimeout(retry);
      clearTimeout(acknowledgement);
      controls.current = null;
      void drag.stop();
      connection?.disconnect();
    };
  }, [enabled, status, tabId, tabUrl]);

  return {
    enabled, status, cameraActive, hasPage: tabId != null, page, pose, cameraError, clickStatus, dragStatus, video,
    toggle() {
      if (enabled) { setEnabled(false); setCameraActive(false); return; }
      setStatus("loading");
      setPose("none");
      setCameraError("");
      setClickStatus("");
      setEnabled(true);
    },
    grantCamera() {
      chrome.tabs.create({ url: chrome.runtime.getURL("gesture-camera.html") }).catch((error) => {
        setCameraError(error.message);
        setStatus("error");
      });
    },
  };
}

export function GestureModeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 9V5h4m6 0h4v4m0 6v4h-4m-6 0H5v-4" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

const poseLabels = {
  none: "Show one hand to the camera",
  point: "Tracking index finger",
  pinch: "Pinch detected",
  grab: "Aim at an object, then open your palm",
  scroll: "Fist ready. Raise or lower it to scroll.",
  "scroll-up": "Scrolling up",
  "scroll-down": "Scrolling down",
};

const dragLabels = {
  ready: "Grab ready. Move your open palm.",
  dragging: "Dragging. Lower your hand to release.",
  missed: "Aim again at the object or its drag handle.",
  unavailable: "Chrome could not start this drag. Release and try again.",
};

export function GestureModeStatus({ mode, gazeOverlayOpen }) {
  if (!mode.enabled) return null;
  return (
    <section className="glass card" aria-label="Gesture mode">
      <h3>Gesture mode</h3>
      <video ref={mode.video} className="gesture-preview" muted playsInline hidden={!mode.cameraActive} aria-label="Gesture camera preview" />
      {mode.status === "loading" && <p className="muted" role="status">Starting gesture tracking…</p>}
      {mode.status === "permission" && <button type="button" className="btn small" onClick={mode.grantCamera}>Allow gesture camera</button>}
      {mode.status === "error" && <p className="err" role="status">{mode.cameraError || "Could not start the gesture camera."} Toggle Gesture mode to retry.</p>}
      {mode.status === "ready" && <p className="gesture-state muted" role="status">{mode.clickStatus || (mode.pose === "grab" && dragLabels[mode.dragStatus]) || poseLabels[mode.pose]}</p>}
      {mode.status === "ready" && (!mode.hasPage ? (
        <p className="muted" role="status">Open a regular website to use Gesture mode.</p>
      ) : mode.page !== "ready" ? (
        <p className="muted" role="status">{mode.page === "connecting" ? "Connecting to this tab…" : "Gesture mode could not connect to this tab. Refresh the page."}</p>
      ) : gazeOverlayOpen ? (
        <p className="muted" role="status">Gesture mode is paused while the gaze overlay is open.</p>
      ) : (
        <ul className="gesture-guide muted">
          <li>Point with your index finger to aim.</li>
          <li>Pinch your thumb and index finger to click.</li>
          <li>Point at an object or its drag handle. Open your palm and move it to drag. Lower your hand to release.</li>
          <li>Close your fist, then raise it to scroll up or lower it to scroll down.</li>
        </ul>
      ))}
    </section>
  );
}
