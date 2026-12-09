import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { readFace } from "./tracking.js";

export async function runHeadCamera(video, signal, onFrame, onCameraChange) {
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
    audio: false,
  });
  let model;
  let timer;
  const release = () => {
    clearInterval(timer);
    video.pause();
    video.srcObject = null;
    stream.getTracks().forEach((track) => track.stop());
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    signal.throwIfAborted();
    onCameraChange?.(true);
    const assets = await FilesetResolver.forVisionTasks(chrome.runtime.getURL("mediapipe/wasm"));
    signal.throwIfAborted();
    model = await FaceLandmarker.createFromOptions(assets, {
      baseOptions: { modelAssetPath: chrome.runtime.getURL("mediapipe/face_landmarker.task") },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    signal.throwIfAborted();
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();

    await new Promise((resolve, reject) => {
      signal.addEventListener("abort", resolve, { once: true });
      const ended = () => reject(new Error("The head-pointer camera disconnected."));
      const [track] = stream.getVideoTracks();
      track.addEventListener("ended", ended, { once: true, signal });
      if (track.readyState === "ended") { ended(); return; }
      let previousTime = -1;
      timer = setInterval(() => {
        try {
          const now = performance.now();
          if (video.readyState < 2 || video.currentTime === previousTime) return;
          previousTime = video.currentTime;
          onFrame(readFace(model.detectForVideo(video, now), video.videoWidth / video.videoHeight), now);
        } catch (error) { reject(error); }
      }, 33);
    });
  } finally {
    signal.removeEventListener("abort", release);
    release();
    onCameraChange?.(false);
    model?.close();
  }
}
