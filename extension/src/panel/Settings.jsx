import { useState } from "react";
import { MODELS } from "../lib/hcompany.js";
import { Icon, Switch } from "./ui.jsx";

export function Settings({ s, update, handPointer, onClose, onReplay }) {
  const [d, setD] = useState(s);
  const set = (k) => (e) => setD({ ...d, [k]: e.target.type === "number" ? Number(e.target.value) : e.target.value });
  const FIELDS = ["hKey", "elevenLabsKey", "speechInput", "wakePhrase", "agentModel", "suggestModel", "maxSteps", "voice", "sttLang", "confirmVoice", "muted", "profile"];
  const save = async () => {
    const patch = Object.fromEntries(FIELDS.map((k) => [k, typeof d[k] === "string" && k.endsWith("Key") ? d[k].trim() : d[k]]));
    await update(patch);
    onClose();
  };
  return (
    <div className="sheet" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="glass" role="dialog" aria-label="Settings">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Settings</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>

        <Switch title="Hand Pointer" hint="Use index-finger pointing and dwell clicks." checked={handPointer.enabled} onChange={handPointer.toggle} />

        <label className="field-label" htmlFor="s-h">H Company API key</label>
        <input id="s-h" className="input" type="password" autoComplete="off" value={d.hKey} onChange={set("hKey")} placeholder="platform.hcompany.ai → API keys" />
        <label className="field-label" htmlFor="s-am">Agent model (runs the actions)</label>
        <select id="s-am" className="select" value={d.agentModel} onChange={set("agentModel")}>{MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <label className="field-label" htmlFor="s-sm">Suggestion model (proposes the 4 / 9 actions)</label>
        <select id="s-sm" className="select" value={d.suggestModel} onChange={set("suggestModel")}>{MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <label className="field-label" htmlFor="s-ms">Max agent steps</label>
        <input id="s-ms" className="input" type="number" min="3" max="60" value={d.maxSteps} onChange={set("maxSteps")} />

        <label className="field-label" htmlFor="s-m">ElevenLabs API key</label>
        <input id="s-m" className="input" type="password" autoComplete="off" value={d.elevenLabsKey} onChange={set("elevenLabsKey")} placeholder="ElevenLabs API key" />
        <label className="field-label" htmlFor="s-v">ElevenLabs voice ID</label>
        <input id="s-v" className="input" value={d.voice} onChange={set("voice")} placeholder="JBFqnCBsd6RMkjVDRZzb" />
        <label className="field-label" htmlFor="s-input">Speech input</label>
        <select id="s-input" className="select" value={d.speechInput} onChange={set("speechInput")}>
          <option value="elevenlabs">ElevenLabs with browser fallback</option>
          <option value="browser">Browser only (save credits)</option>
        </select>
        <label className="field-label" htmlFor="s-l">Dictation language (blank = provider default)</label>
        <input id="s-l" className="input" value={d.sttLang} onChange={set("sttLang")} placeholder="en" maxLength={5} />
        <Switch title="Listen for Hey Glance" hint="Browser speech recognition listens while the side panel is open. Say Hey Glance, then wait for the cue." checked={d.wakePhrase} onChange={(v) => setD({ ...d, wakePhrase: v })} />
        <Switch title="Confirm triple-blink commands" hint="Read back commands started by triple blink before running them" checked={d.confirmVoice} onChange={(v) => setD({ ...d, confirmVoice: v })} />
        <Switch title="Mute narration" hint=" Voice guidance during onboarding and runs" checked={d.muted} onChange={(v) => setD({ ...d, muted: v })} />

        <label className="field-label" htmlFor="s-p">About me (used to fill forms and write messages)</label>
        <textarea id="s-p" className="textarea" value={d.profile} onChange={set("profile")} placeholder={"Name: Alex Doe\nEmail: alex@example.com\nRole: Developer, London\nGitHub: alexdoe"} />
        <p className="muted">Shared with the H Company agent only while it runs a task. Never put passwords here.</p>

        <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
          <button className="btn small" onClick={onReplay}>Replay onboarding</button>
          <button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
