const allow = document.getElementById("allow");
const status = document.getElementById("status");

allow.addEventListener("click", async () => {
  allow.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    stream.getTracks().forEach((track) => track.stop());
    await chrome.runtime.sendMessage({ type: "gesture-camera-granted" });
    status.textContent = "Camera enabled. Return to Glance to use Gesture mode.";
    window.close();
  } catch {
    status.textContent = "Camera access is unavailable. Check Chrome’s site controls and try again.";
    allow.disabled = false;
  }
});
