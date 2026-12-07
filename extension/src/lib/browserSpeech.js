// Voice commands share the browser recognition session lifecycle.
export function browserSpeech({ signal, language, onStart, onPhase, maxMs = 25_000, noSpeechMs = 9_000 } = {}) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Recognition) throw new Error("Browser speech recognition is unavailable. Try ElevenLabs in Settings.");
  const recognition = new Recognition();
  if (language?.trim()) recognition.lang = language.trim();
  recognition.interimResults = true;

  let transcript = "";
  let speechTimer;
  let timeLimit;
  let stopping = false;
  let ended = false;
  let cancelled = false;
  let failure;
  let resolve;
  let reject;
  const done = new Promise((res, rej) => { resolve = res; reject = rej; });
  // Recognition can fail before the panel asks for the final result.
  done.catch(() => {});
  const stop = () => {
    if (stopping) return;
    stopping = true;
    onPhase?.("transcribing");
    recognition.stop();
  };
  const cancel = () => {
    if (ended || cancelled) return;
    cancelled = true;
    stopping = true;
    recognition.abort();
  };
  recognition.onstart = () => { if (!stopping) onStart?.(); };
  recognition.onspeechstart = () => clearTimeout(speechTimer);
  recognition.onspeechend = stop;
  recognition.onresult = ({ results }) => {
    transcript = Array.from(results).filter((result) => result.isFinal).map((result) => result[0].transcript).join(" ").trim();
  };
  recognition.onerror = ({ error }) => {
    if (error === "not-allowed" || error === "service-not-allowed") {
      failure = new DOMException("Microphone permission denied.", "NotAllowedError");
    } else if (error !== "no-speech" && error !== "aborted") {
      failure = new Error("Browser dictation failed (" + error + "). Try again or select ElevenLabs in Settings.");
    }
  };
  recognition.onend = () => {
    ended = true;
    stopping = true;
    signal?.removeEventListener("abort", cancel);
    clearTimeout(speechTimer);
    clearTimeout(timeLimit);
    if (cancelled) resolve("");
    else if (failure) reject(failure);
    else resolve(transcript);
  };
  signal?.throwIfAborted();
  recognition.start();
  signal?.addEventListener("abort", cancel, { once: true });
  speechTimer = setTimeout(stop, noSpeechMs);
  timeLimit = setTimeout(stop, maxMs);
  return { done, stop, cancel };
}
