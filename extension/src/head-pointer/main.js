import "../panel/glass.css";

const root = document.getElementById("root");
root.innerHTML = '<main class="app"><section class="glass card" aria-labelledby="heading">' +
  '<h1 id="heading">Allow the head camera</h1>' +
  '<p class="lead">Glance uses your camera to follow head movement and blinks. The video stays on this device.</p>' +
  '<button type="button" id="allow" class="btn primary">Allow camera</button>' +
  '<p id="status" role="status"></p></section></main>';

const button = document.getElementById("allow");
const status = document.getElementById("status");
button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Choose Allow in Chrome’s camera prompt.";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((track) => track.stop());
    await chrome.runtime.sendMessage({ type: "glance-head-camera-granted" }).catch(() => {});
    status.textContent = "Camera enabled. Return to your website and the Glance side panel.";
    window.close();
  } catch {
    status.textContent = "Allow camera access in Chrome’s site controls and try again.";
    button.disabled = false;
  }
});
