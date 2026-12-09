import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

export async function runGestureCamera({ video, signal, onCameraChange, onReady, onFrame }) {
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
    audio: false,
  });
  let landmarker;
  let timer;
  const releaseCamera = () => {
    clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
    if (video.srcObject === stream) {
      video.pause();
      video.srcObject = null;
    }
  };
  signal.addEventListener("abort", releaseCamera, { once: true });
  try {
    signal.throwIfAborted();
    video.srcObject = stream;
    onCameraChange(true);
    await video.play();
    signal.throwIfAborted();
    const runtime = await FilesetResolver.forVisionTasks(chrome.runtime.getURL("mediapipe/wasm"));
    signal.throwIfAborted();
    landmarker = await HandLandmarker.createFromOptions(runtime, {
      baseOptions: { modelAssetPath: chrome.runtime.getURL("mediapipe/hand_landmarker.task") },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: .45,
      minHandPresenceConfidence: .45,
      minTrackingConfidence: .5,
    });
    signal.throwIfAborted();

    await new Promise((resolve, reject) => {
      const [track] = stream.getVideoTracks();
      const ended = () => reject(new Error("The gesture camera disconnected."));
      signal.addEventListener("abort", resolve, { once: true });
      track.addEventListener("ended", ended, { once: true, signal });
      if (track.readyState === "ended") { ended(); return; }
      let previousFrame = -1;
      timer = setInterval(() => {
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.currentTime === previousFrame) return;
        try {
          const now = performance.now();
          previousFrame = video.currentTime;
          const { landmarks, worldLandmarks } = landmarker.detectForVideo(video, now);
          onFrame(landmarks[0], now, video.videoWidth / video.videoHeight, worldLandmarks[0]);
        } catch (error) { reject(error); }
      }, 34);
      onReady();
    });
  } finally {
    signal.removeEventListener("abort", releaseCamera);
    releaseCamera();
    onCameraChange(false);
    landmarker?.close();
  }
}
