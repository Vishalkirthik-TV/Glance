const labels = {
  on: "Camera on",
  starting: "Starting…",
  blocked: "Blocked",
  error: "Camera error",
  off: "Camera off",
};

const descriptions = {
  on: "using the camera",
  starting: "starting",
  blocked: "needs camera permission",
  error: "camera unavailable",
};

function pointerState(pointer) {
  if (!pointer.enabled) return "off";
  if (pointer.cameraActive) return "on";
  if (pointer.status === "permission") return "blocked";
  if (pointer.status === "error") return "error";
  return "starting";
}

export function CameraStatus({ gaze, gazePermissionError, hand, head, gesture }) {
  const gazeState = gaze.cameraActive ? "on"
    : gazePermissionError || gaze.error?.name === "NotAllowedError" ? "blocked"
    : gaze.status === "loading" ? "starting"
    : gaze.status === "idle" ? "off" : "error";
  const cameras = [
    ["Eye tracking", gazeState], ["Hand pointer", pointerState(hand)],
    ["Head pointer", pointerState(head)], ["Gesture mode", pointerState(gesture)],
  ];
  const state = ["on", "starting", "blocked", "error"].find((state) => cameras.some(([, status]) => status === state)) ?? "off";
  const details = cameras.filter(([, status]) => status !== "off").map(([name, status]) => `${name}: ${descriptions[status]}`).join(". ");
  const label = details ? `${labels[state]}. ${details}.` : labels[state];

  return (
    <span className="camera-status" data-state={state} role="status" title={label}>
      <span className="camera-led" aria-hidden="true" />
      <span aria-hidden="true">{labels[state]}</span>
      <span className="camera-status-description">{label}</span>
    </span>
  );
}
