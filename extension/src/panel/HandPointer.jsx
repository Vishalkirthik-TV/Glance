import { useEffect, useRef, useState } from "react";
import { createHandGesture } from "../lib/handGesture.js";
import { createHandCalibration } from "../lib/handCalibration.js";
import { ensureOverlay } from "../lib/page.js";

export function useHandPointer(tab) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("loading");
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [pageError, setPageError] = useState(false);
  const session = useRef(null);
  const mapping = useRef(null);
  const capture = useRef(null);
  const [calibration, setCalibration] = useState(null);
  const [calibrationAttempt, setCalibrationAttempt] = useState(0);
  const tabId = tab?.id;
  const tabUrl = tab?.url;

  useEffect(() => {
    if (!enabled) return;
    const onMessage = (message, sender) => {
      if (message?.type === "hand-camera-granted" && sender.url === chrome.runtime.getURL("hand-camera.html")) {
        setStatus("loading");
        setCameraAttempt((attempt) => attempt + 1);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    import("../lib/handCamera.js").then(({ runHandCamera }) => runHandCamera({
      signal,
      onReady: () => setStatus("ready"),
      onResult: (result, now) => session.current?.(result, now),
    })).catch((error) => {
      if (signal.aborted) return;
      if (error.name === "NotAllowedError") setStatus("permission");
      else {
        console.warn("Glance hand pointer:", error);
        setStatus("error");
      }
    });
    return () => controller.abort();
  }, [enabled, cameraAttempt]);

  useEffect(() => {
    if (!enabled || status !== "ready" || tabId == null) return;
    let cancelled = false;
    let port;
    let retry;
    const connect = async () => {
      try {
        if (!(await ensureOverlay(tabId))?.ok) throw new Error("Page overlay unavailable");
        if (cancelled) return;
        port = chrome.tabs.connect(tabId, { name: "glance-hand-pointer", frameId: 0 });
        const current = port;
        current.onDisconnect.addListener(() => {
          if (cancelled || port !== current) return;
          session.current = null;
          capture.current = null;
          retry = setTimeout(connect, 350);
        });
        const emit = (message) => {
          try { current.postMessage(message); } catch { /* a navigation closed the port */ }
        };
        if (mapping.current) session.current = createHandGesture(emit, mapping.current);
        else {
          const sampler = createHandCalibration(emit, setCalibration, (mapPoint) => {
            mapping.current = mapPoint;
            session.current = createHandGesture(emit, mapPoint);
            capture.current = null;
            setCalibration(null);
          });
          session.current = sampler.update;
          capture.current = sampler.capture;
        }
        setPageError(false);
      } catch {
        if (!cancelled) setPageError(true);
      }
    };
    connect();
    return () => {
      cancelled = true;
      clearTimeout(retry);
      session.current = null;
      capture.current = null;
      port?.disconnect();
    };
  }, [enabled, status, tabId, tabUrl, calibrationAttempt]);

  return {
    enabled, status, pageError, calibration, hasPage: tabId != null,
    captureCorner() { capture.current?.(); },
    recalibrate() {
      mapping.current = null;
      session.current = null;
      capture.current = null;
      setCalibrationAttempt((attempt) => attempt + 1);
    },
    toggle() {
      mapping.current = null;
      session.current = null;
      capture.current = null;
      setStatus("loading");
      setPageError(false);
      setEnabled(!enabled);
    },
    grantCamera() {
      chrome.tabs.create({ url: chrome.runtime.getURL("hand-camera.html") }).catch((error) => {
        console.warn("Glance hand camera permission:", error);
        setStatus("error");
      });
    },
  };
}

export function HandPointerIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 12V5a1.6 1.6 0 0 1 3.2 0v5l4 .8a2.7 2.7 0 0 1 2.2 3.1l-.7 4a3 3 0 0 1-3 2.5h-2.2a4 4 0 0 1-3.1-1.5L4.2 14a1.6 1.6 0 0 1 2.4-2.1L8 13" />
      <path d="M17 3.5l4.6 3.2-2.5.5-1.1 2.2z" />
    </svg>
  );
}

export function HandPointerStatus({ pointer }) {
  if (!pointer.enabled) return null;
  return (
    <section className="glass card" aria-label="Hand pointer">
      <h3>Hand pointer</h3>
      {pointer.status === "loading" && <p className="muted" role="status">Starting hand tracking…</p>}
      {pointer.status === "permission" && <button type="button" className="btn small" onClick={pointer.grantCamera}>Allow hand camera</button>}
      {pointer.status === "error" && <p className="err" role="status">Could not start the hand camera. Check the camera, then toggle Hand pointer mode to retry.</p>}
      {pointer.status === "ready" && (!pointer.hasPage || pointer.pageError ? (
        <p className="muted" role="status">Open a regular website to use the hand pointer.</p>
      ) : pointer.calibration ? (
        <>
          <p className="muted" role="status">
            {pointer.calibration.error ? "The four points overlap or are out of order. Start over and use four distinct corners." : (
              <>
                Calibration {pointer.calibration.index + 1} of {pointer.calibration.count}. Move your index fingertip toward the {pointer.calibration.corner.replace("-", " ")} marker and hold.
                <br />{pointer.calibration.detected ? "Fingertip detected" : "Keep your fingertip visible to the camera."}
              </>
            )}
          </p>
          <div className="row">
            <button type="button" className="btn small" disabled={!pointer.calibration.canCapture} onClick={pointer.captureCorner}>Capture this point</button>
            <button type="button" className="btn small" onClick={pointer.recalibrate}>Start over</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted" role="status">Hold the pointer on a target until the ring fills to click. Show an open palm to scroll down, or raise only your pinky to scroll up.</p>
          <button type="button" className="btn small" onClick={pointer.recalibrate}>Recalibrate hand pointer</button>
        </>
      ))}
    </section>
  );
}
