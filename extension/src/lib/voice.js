// ElevenLabs narration and speech recognition with optional browser dictation.
import { loadSettings } from "./storage.js";
import { PRERENDERED } from "./lines.js";
import { browserSpeech } from "./browserSpeech.js";

const API = "https://api.elevenlabs.io/v1";
let audio = null;
let stopBrowserSpeech;
let token = 0;
const cache = new Map(); // text -> object URL, so repeated prompts play instantly

export function stopSpeaking() {
  token++;
  audio?.pause(); audio = null;
  stopBrowserSpeech?.();
}

function speakInBrowser(text) {
  const synth = globalThis.speechSynthesis;
  if (!synth || !globalThis.SpeechSynthesisUtterance) return;
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    const done = () => {
      clearTimeout(timeout);
      if (stopBrowserSpeech === cancel) stopBrowserSpeech = null;
      resolve();
    };
    const cancel = () => { done(); synth.cancel(); };
    const timeout = setTimeout(cancel, 30_000);
    utterance.onend = done;
    utterance.onerror = done;
    stopBrowserSpeech = cancel;
    try { synth.speak(utterance); } catch { done(); }
  });
}

/** Speak `text` unless muted. Resolves when playback ends (or right away if muted / interrupted). */
export async function speak(text, { browserFallback = false } = {}) {
  stopSpeaking();
  const mine = token;
  const s = await loadSettings();
  if (mine !== token || s.muted || !text) return;
  try {
    const welcome = text === PRERENDERED.welcome;
    if (!s.elevenLabsKey && !welcome) return browserFallback ? speakInBrowser(text) : undefined;
    const cacheKey = JSON.stringify([s.voice, s.ttsModel, text]);
    let url = s.elevenLabsKey ? cache.get(cacheKey) : chrome.runtime.getURL("voice/welcome.mp3");
    if (!url) {
      const r = await fetch(API + "/text-to-speech/" + encodeURIComponent(s.voice), {
        method: "POST",
        headers: { "xi-api-key": s.elevenLabsKey, "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: s.ttsModel, text: text.slice(0, 2000) }),
        signal: browserFallback ? AbortSignal.timeout(8000) : undefined,
      });
      if (!r.ok) throw new Error("Narration failed");
      url = URL.createObjectURL(await r.blob());
      cache.set(cacheKey, url);
    }
    if (mine !== token) return;
    const player = new Audio(url);
    audio = player;
    const ended = new Promise((res) => { player.onended = res; player.onerror = res; player.onpause = res; });
    await player.play();
    await ended;
  } catch {
    if (browserFallback && mine === token) return speakInBrowser(text);
  }
}

/** A short synthesised cue (no speech, so the mic never hears the narrator). */
export function cue(kind) {
  try {
    const ctx = new AudioContext();
    const notes = { start: [660, 880], done: [880, 660], error: [220, 180], tick: [740] }[kind] || [660];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.07;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.start(t); o.stop(t + 0.1);
    });
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch { /* no audio */ }
}

const MIC = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, sampleRate: { ideal: 16000 } };
const pickMime = () => ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find((m) => MediaRecorder.isTypeSupported?.(m));

let limitedKey;
const useBrowser = (s) => s.speechInput === "browser" || !s.elevenLabsKey || limitedKey === s.elevenLabsKey;

export async function transcribe(blob, s, signal) {
  const form = new FormData();
  form.set("model_id", s.sttModel);
  form.set("file", blob, blob.type.includes("ogg") ? "speech.ogg" : "speech.webm");
  if (s.sttLang) form.set("language_code", s.sttLang.trim().split("-")[0]);
  const r = await fetch(API + "/speech-to-text", {
    method: "POST", headers: { "xi-api-key": s.elevenLabsKey }, body: form, signal,
  });
  if (!r.ok) {
    const problem = await r.json().catch(() => null);
    const code = problem?.detail?.status ?? problem?.detail?.code;
    if (r.status === 402 || r.status === 429 || code === "quota_exceeded") {
      limitedKey = s.elevenLabsKey;
      throw new Error("ElevenLabs hit a usage limit. Activate the mic again and repeat your task using browser dictation.");
    }
    throw new Error("ElevenLabs transcription failed (HTTP " + r.status + "). Check Settings or select Browser only.");
  }
  const text = ((await r.json()).text || "").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

/**
 * Hands-free dictation for the triple-blink gesture. Opens the mic, plays a cue once it is really
 * recording (so the first word is never clipped), detects when you start and stop speaking, then
 * transcribes. Returns { done: Promise<string>, stop(), cancel() }.
 *   onLevel(0..1)  live mic level for the on-page meter
 */
export async function listen({ signal, onLevel, onPhase, maxMs = 25_000, noSpeechMs = 9_000, silenceMs = 1400, shortReply = false } = {}) {
  const s = await loadSettings();
  stopSpeaking();
  signal?.throwIfAborted();
  if (useBrowser(s)) return browserSpeech({ signal, language: s.sttLang, onStart: () => cue("start"), onPhase, maxMs, noSpeechMs });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
  if (signal?.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    signal.throwIfAborted();
  }
  const ctx = new AudioContext();
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  const mime = pickMime();
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.start(250);

  let cancelled = false, finish;
  const finished = new Promise((r) => { finish = r; });
  const t0 = performance.now();
  let floor = 0.004, speechMs = 0, lastVoice = 0, spoke = false, last = t0, n = 0;
  const timer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length), now = performance.now(), dt = now - last; last = now;
    onLevel?.(rms);
    if (now - t0 < (shortReply ? 200 : 350)) { floor = Math.max(0.002, Math.min(0.05, (floor * n + rms) / (n + 1))); n++; return; } // learn room noise
    const loud = rms > Math.max(0.018, floor * 3.2);
    if (loud) { speechMs += dt; lastVoice = now; if (speechMs > (shortReply ? 90 : 160)) spoke = true; }
    else if (!spoke) speechMs = Math.max(0, speechMs - dt); // brief clicks don't count as speech
    if (spoke && now - lastVoice > silenceMs) finish("silence");
    else if (!spoke && now - t0 > noSpeechMs) finish("nospeech");
    else if (now - t0 > maxMs) finish("max");
  }, 50);

  const release = () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); };
  const cancel = () => { cancelled = true; finish("cancel"); };
  signal?.addEventListener("abort", cancel, { once: true });
  cue("start");
  const done = finished.then(async (why) => {
    try { rec.state !== "inactive" && rec.stop(); await stopped; } finally { release(); }
    if (cancelled || why === "nospeech" || !spoke) return "";
    onPhase?.("transcribing");
    return transcribe(new Blob(chunks, { type: rec.mimeType || "audio/webm" }), s, signal);
  }).finally(() => signal?.removeEventListener("abort", cancel));
  return { done, stop: () => finish("manual"), cancel };
}
