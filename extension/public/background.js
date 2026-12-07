// Service worker: open the side panel from the toolbar button, and relay page events to it.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== "toggle-voice-input" || tab?.windowId == null) return;
  const windowId = tab.windowId;
  chrome.sidePanel.open({ windowId }).catch((error) => console.warn("Glance voice panel:", error));
  chrome.storage.session.set({ ["voiceShortcut:" + windowId]: { id: crypto.randomUUID(), time: Date.now() } }).catch((error) => console.warn("Glance voice shortcut:", error));
});

// Live builds (npm run live) write build.json next to the manifest. When a newer build lands,
// reload so Chrome runs it. Never while the side panel is open: that would switch the camera off
// mid-use, so the panel shows "Update now" instead. Other builds ship build.json with live: false.
const readBuild = () => fetch(chrome.runtime.getURL("build.json"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
async function checkBuild() {
  const now = await readBuild();
  if (!now?.live) return;
  const { loadedBuild } = await chrome.storage.session.get("loadedBuild");
  if (!loadedBuild) { await chrome.storage.session.set({ loadedBuild: now.id }); return; } // cleared on every reload
  if (now.id === loadedBuild) return;
  const panels = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }).catch(() => []);
  if (!panels.length) chrome.runtime.reload();
}
readBuild().then((b) => { if (b?.live) chrome.alarms.create("live-build", { periodInMinutes: 0.5 }); checkBuild(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "live-build") checkBuild(); });
