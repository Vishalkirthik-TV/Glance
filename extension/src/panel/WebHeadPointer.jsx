import { useEffect, useRef, useState } from "react";
import { ensureOverlay } from "../lib/page.js";
import { createHeadPointer, HEAD_FACE_GRACE_MS, HEAD_TARGETS } from "../head-pointer/tracking.js";
import { createHeadCalibration } from "../head-pointer/calibration.js";

export function useWebHeadPointer(tab) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("starting");
  const [cameraActive, setCameraActive] = useState(false);
  const [message, setMessage] = useState("");
  const [step, setStep] = useState(0);
  const [lastGesture, setLastGesture] = useState("");
  const [eyes, setEyes] = useState("");
  const [clickResult, setClickResult] = useState("");
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [pageError, setPageError] = useState(false);
  const video = useRef(null);
  const session = useRef(null);
  const port = useRef(null);
  const tabId = tab?.id;
  const tabUrl = tab?.url;

  function send(event) {
    try { port.current?.postMessage(event); } catch { /* The page is navigating. */ }
  }

  function beginCalibration(current) {
    current.pointer = null;
    current.centered = false;
    send({ type: "pause" });
    setStep(0);
    setLastGesture("");
    setClickResult("");
    setEyes("");
    setMessage("");
    setStatus("calibrating");
    current.calibration = createHeadCalibration((target, index, progress) => {
      setStep(index);
      send({ type: "calibrate", target, progress, center: false });
    }, (direction) => {
      if (session.current !== current) return;
      current.calibration = null;
      if (!direction) {
        send({ type: "pause" });
        setMessage("Calibration could not map your head movement. Try the dots again.");
        setStatus("retry");
        current.calibrationFailed = true;
        return;
      }
      current.pointer = createHeadPointer(direction, send, () => {
        current.centered = true;
        send({ type: "presence" });
        setStatus("active");
      }, (gesture) => {
        setLastGesture(gesture);
        setClickResult("");
      }, setEyes);
      send({ type: "calibrate", target: HEAD_TARGETS[0], progress: 0, center: true });
      setStatus("center");
    });
  }

  useEffect(() => {
    if (!enabled) return;
    const permissionPage = chrome.runtime.getURL("head-pointer.html");
    const onGrant = (event, sender) => {
      if (event?.type !== "glance-head-camera-granted" || sender.url !== permissionPage) return;
      setCameraActive(false);
      setStatus("starting");
      setCameraAttempt((attempt) => attempt + 1);
    };
    chrome.runtime.onMessage.addListener(onGrant);
    return () => chrome.runtime.onMessage.removeListener(onGrant);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const current = { lastFaceAt: -Infinity, lastPresence: 0 };
    session.current = current;
    import("../head-pointer/camera.js").then(({ runHeadCamera }) => runHeadCamera(
      video.current, controller.signal, (face, now) => {
        if (controller.signal.aborted || session.current !== current) return;
        const faceGap = now - current.lastFaceAt > HEAD_FACE_GRACE_MS;
        if (face) current.lastFaceAt = now;
        if (current.pointer) {
          if (faceGap && current.centered) {
            current.centered = false;
            send({ type: "pause" });
            setStatus("center");
          }
          current.pointer(face, now);
          if (face && current.centered && now - current.lastPresence >= 140) {
            send({ type: "presence" });
            current.lastPresence = now;
          }
          return;
        }

        if (!port.current || current.calibrationFailed) return;
        if (!current.calibration) beginCalibration(current);
        current.calibration(face, now);
      },
      (active) => { if (!controller.signal.aborted) setCameraActive(active); },
    )).catch((error) => {
      if (controller.signal.aborted) return;
      current.pointer = null;
      current.centered = false;
      send({ type: "pause" });
      if (error.name === "NotAllowedError") setStatus("permission");
      else {
        setMessage(error.message || "Could not start head tracking.");
        setStatus("error");
      }
    });

    return () => { session.current = null; controller.abort(); };
  }, [enabled, cameraAttempt]);

  useEffect(() => {
    if (!enabled || tabId == null) return;
    let cancelled = false;
    let connection;
    let timer;
    const pauseTracking = () => {
      const current = session.current;
      if (current) current.calibration = null;
      if (current?.pointer) {
        current.pointer(null, performance.now());
        current.centered = false;
        setStatus("center");
      }
    };
    const connect = async () => {
      try {
        if (!(await ensureOverlay(tabId))?.ok) throw new Error("Page overlay unavailable.");
        if (cancelled) return;
        connection = chrome.tabs.connect(tabId, { name: "glance-web-head-pointer", frameId: 0 });
        port.current = connection;
        connection.onMessage.addListener((message) => {
          if (!cancelled && message?.type === "click-result" && typeof message.message === "string") setClickResult(message.message);
        });
        pauseTracking();
        connection.onDisconnect.addListener(() => {
          if (cancelled) return;
          void chrome.runtime.lastError;
          port.current = null;
          pauseTracking();
          timer = setTimeout(connect, 350);
        });
        setPageError(false);
      } catch {
        if (!cancelled) setPageError(true);
      }
    };
    connect();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      port.current = null;
      connection?.disconnect();
    };
  }, [enabled, tabId, tabUrl]);

  return {
    enabled, status, cameraActive, message, step, lastGesture, eyes, clickResult, video, pageError, hasPage: tabId != null,
    toggle() {
      send({ type: "pause" });
      if (enabled) session.current = null;
      setCameraActive(false);
      setStatus("starting");
      setMessage("");
      setLastGesture("");
      setClickResult("");
      setEyes("");
      setEnabled(!enabled);
    },
    grantCamera() {
      chrome.tabs.create({ url: chrome.runtime.getURL("head-pointer.html") }).catch((error) => {
        setMessage(error.message);
        setStatus("error");
      });
    },
    recalibrate() {
      const current = session.current;
      if (!current || !port.current) return;
      current.calibrationFailed = false;
      beginCalibration(current);
    },
  };
}

export function WebHeadPointerStatus({ pointer }) {
  if (!pointer.enabled) return null;
  return (
    <section className="glass card" aria-label="Head pointer">
      <h3>Head pointer</h3>
      <video ref={pointer.video} muted playsInline aria-hidden="true" style={{
        display: pointer.status === "calibrating" ? "block" : "none",
        maxHeight: 128, width: "100%", objectFit: "contain", transform: "scaleX(-1)",
      }} />
      {pointer.message && <p className="err" role="status">{pointer.message}</p>}
      {pointer.status === "starting" && <p className="muted" role="status">Starting head tracking…</p>}
      {pointer.status === "permission" && <button type="button" className="btn small" onClick={pointer.grantCamera}>Allow head camera</button>}
      {!pointer.hasPage || pointer.pageError ? <p className="muted">Open a regular website to use the head pointer.</p> : null}
      {pointer.status === "calibrating" && (
        <p className="muted" role="status">Calibration {pointer.step + 1} of {HEAD_TARGETS.length}. Face the dot on the page and hold until it moves.</p>
      )}
      {pointer.status === "center" && <p className="muted" role="status">Face the center of the page to resume.</p>}
      {pointer.status === "active" && <p className="muted" role="status">Left wink or blink twice to click. Right wink to right-click where supported. Hold at the top edge to scroll down or the bottom edge to scroll up.</p>}
      {pointer.status === "active" && pointer.eyes && <p className="muted">{pointer.eyes}</p>}
      {pointer.status === "active" && pointer.lastGesture && <p className="muted" role="status">
        {pointer.lastGesture}{pointer.clickResult ? ". " + pointer.clickResult : ""}
      </p>}
      {(["active", "center", "calibrating", "retry"].includes(pointer.status)) && (
        <button type="button" className="btn small" onClick={pointer.recalibrate}>Recalibrate head pointer</button>
      )}
    </section>
  );
}
