import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";

export async function runHandCamera({ signal, onReady, onResult, onCameraChange }) {
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false });
  let recognizer;
  let frame;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  const releaseCamera = () => {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
    video.pause();
    video.srcObject = null;
  };
  signal.addEventListener("abort", releaseCamera, { once: true });

  try {
    signal.throwIfAborted();
    onCameraChange?.(true);
    const vision = await FilesetResolver.forVisionTasks(chrome.runtime.getURL("mediapipe/wasm"));
    signal.throwIfAborted();
    recognizer = await GestureRecognizer.createFromOptions(vision, {
      baseOptions: { modelAssetPath: chrome.runtime.getURL("mediapipe/gesture_recognizer.task") },
      runningMode: "VIDEO",
      numHands: 1,
    });
    signal.throwIfAborted();
    await video.play();
    signal.throwIfAborted();
    onReady();

    await new Promise((resolve, reject) => {
      signal.addEventListener("abort", resolve, { once: true });
      const track = stream.getVideoTracks()[0];
      const ended = () => reject(new Error("Hand pointer camera disconnected."));
      track.addEventListener("ended", ended, { once: true, signal });
      if (track.readyState === "ended") { ended(); return; }
      let lastTime = -Infinity;
      let lastVideoTime = -1;
      function update(now) {
        try {
          if (video.readyState >= 2 && now - lastTime >= 50 && video.currentTime !== lastVideoTime) {
            lastTime = now;
            lastVideoTime = video.currentTime;
            onResult(recognizer.recognizeForVideo(video, now), now);
          }
          if (!signal.aborted) frame = requestAnimationFrame(update);
        } catch (error) { reject(error); }
      }
      frame = requestAnimationFrame(update);
    });
  } finally {
    signal.removeEventListener("abort", releaseCamera);
    releaseCamera();
    onCameraChange?.(false);
    recognizer?.close();
  }
}
