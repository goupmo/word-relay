// Voice input inside the Android app: its WebView has no SpeechRecognition, so the phone's recognizer is
// driven through the AndroidApp bridge and wrapped in the small part of the browser API the game uses.
const bridge = globalThis.AndroidApp;
let current = null;
let serial = 0;

class AppRecognition {
  start() {
    current = this;
    this.id = ++serial;
    bridge.speechStart(this.id, this.lang);
  }

  abort() {
    if (current === this) current = null;
    bridge.speechStop();
  }
}

// Called from Java. kind: 'ready' | 'partial' | 'final' | 'error' | 'end'
globalThis.__speech = (id, kind, data) => {
  const rec = current;
  if (!rec || rec.id !== id) return; // a late event from an earlier session
  if (kind === 'ready') rec.onaudiostart?.();
  else if (kind === 'error') rec.onerror?.({ error: data });
  else if (kind === 'end') { current = null; rec.onend?.(); }
  else if (data.length) {
    const result = Object.assign(data.map((transcript) => ({ transcript })), { isFinal: kind === 'final' });
    rec.onresult?.({ resultIndex: 0, results: [result] });
  }
};

export const AppSR = bridge?.speechAvailable?.() ? AppRecognition : null;
