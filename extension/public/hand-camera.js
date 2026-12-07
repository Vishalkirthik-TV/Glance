const button = document.getElementById("allow");
const status = document.getElementById("status");
button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Choose Allow in Chrome’s camera prompt.";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((track) => track.stop());
    await chrome.runtime.sendMessage({ type: "hand-camera-granted" }).catch(() => {});
    status.textContent = "Camera enabled. Return to your website to use the hand pointer.";
    window.close();
  } catch {
    status.textContent = "Camera access is blocked. Allow it in Chrome’s site controls and try again.";
    button.disabled = false;
  }
});
