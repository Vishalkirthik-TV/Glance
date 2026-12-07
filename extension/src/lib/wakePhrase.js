const WAKE_PHRASE = /^hey[\s,]+glance[.!?,\s]*$/i;

export function watchWakePhrase({ onWake, onError }) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Recognition) {
    onError("Hey Glance needs browser speech recognition.");
    return null;
  }
  const recognition = new Recognition();
  recognition.lang = "en";
  recognition.continuous = true;
  let active = false;
  let disposed = false;
  let woke = false;
  let retry;
  let settle;
  const stopped = new Promise((resolve) => { settle = resolve; });

  const start = () => {
    try { recognition.start(); active = true; }
    catch { disposed = true; settle(); onError("Could not start Hey Glance. Check microphone access."); }
  };
  const stop = () => {
    if (!disposed) {
      disposed = true;
      clearTimeout(retry);
      if (active) recognition.abort();
      else settle();
    }
    return stopped;
  };
  recognition.onresult = ({ results, resultIndex }) => {
    if (disposed || woke) return;
    for (let i = resultIndex; i < results.length; i++) {
      if (results[i].isFinal && WAKE_PHRASE.test(results[i][0].transcript.trim())) {
        woke = true;
        recognition.abort();
        return;
      }
    }
  };
  recognition.onerror = ({ error }) => {
    if (disposed || woke || error === "no-speech" || error === "aborted") return;
    disposed = true;
    onError("Hey Glance is unavailable (" + error + "). Check your microphone and browser speech settings.");
  };
  recognition.onend = () => {
    active = false;
    if (disposed) settle();
    else if (woke) { disposed = true; settle(); onWake(); }
    else retry = setTimeout(start, 350);
  };
  start();
  return { stop };
}
