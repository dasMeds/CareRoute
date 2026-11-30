function ensureSentence(text) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

function lowerFirst(text) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  if (/^[A-Z]{2,}\b/.test(clean)) return clean;
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

export function getSpeechRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported() {
  return Boolean(getSpeechRecognitionCtor());
}

export function isArriveStep(step) {
  if (!step || typeof step !== "object") return false;
  const maneuver = String(step.maneuver || "").toLowerCase();
  const type = String(step.maneuverType || "").toLowerCase();
  return type === "arrive" || maneuver === "arrive" || maneuver.startsWith("arrive-");
}

export function resolveStepIndexByProgress(steps, totalDistanceKm, progress) {
  if (!Array.isArray(steps) || !steps.length) return 0;
  const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
  const lastIndex = steps.length - 1;

  let lastDrivingIndex = lastIndex;
  while (lastDrivingIndex > 0 && isArriveStep(steps[lastDrivingIndex])) {
    lastDrivingIndex -= 1;
  }

  const sumStepKm = steps.reduce((sum, step) => sum + Math.max(0, Number(step?.distanceKm) || 0), 0);
  const totalKm = Math.max(Number(totalDistanceKm) || 0, sumStepKm);
  const traveledKm = clamped * totalKm;
  const remainingKm = Math.max(0, totalKm - traveledKm);

  if (clamped >= 1 || (totalKm > 0 && remainingKm <= 0.03)) {
    return lastIndex;
  }

  if (sumStepKm <= 0) {
    return Math.min(lastDrivingIndex, Math.floor(clamped * (lastDrivingIndex + 1)));
  }

  let accumKm = 0;
  for (let i = 0; i <= lastDrivingIndex; i += 1) {
    accumKm += Math.max(0, Number(steps[i]?.distanceKm) || 0);
    if (traveledKm < accumKm || i === lastDrivingIndex) {
      return i;
    }
  }

  return lastDrivingIndex;
}

export function detectVoiceFilter(transcript) {
  const normalized = String(transcript || "").trim().toLowerCase();
  if (!normalized) return null;

  if (/\b(trauma|emergency|er)\b/.test(normalized)) {
    return "trauma";
  }
  if (/\b(clinic|health\s*center|health\s*station|lying-in|lying\s*in)\b/.test(normalized)) {
    return "clinic";
  }
  if (/\b(hospital|medical\s*center)\b/.test(normalized)) {
    return "hospital";
  }
  return null;
}

export function createVoiceSearchController({
  inputEl,
  buttonEl,
  lang = "en-PH",
  onTranscript,
  onUnsupported,
  onError
} = {}) {
  if (!buttonEl) {
    return { stop() {}, destroy() {}, isListening: () => false };
  }

  let recognition = null;
  let listening = false;

  const setListening = (next) => {
    listening = Boolean(next);
    buttonEl.classList.toggle("is-listening", listening);
    buttonEl.setAttribute("aria-pressed", String(listening));
    buttonEl.setAttribute(
      "aria-label",
      listening ? "Stop voice search" : "Voice search facilities"
    );
    buttonEl.title = listening ? "Listening... tap to stop" : "Voice search";
  };

  const stop = () => {
    if (recognition && listening) {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors when recognition already ended
      }
    }
    setListening(false);
  };

  const handleClick = () => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      onUnsupported?.("Voice search is not supported in this browser.");
      return;
    }

    if (listening) {
      stop();
      return;
    }

    try {
      recognition = new SpeechRecognitionCtor();
      recognition.lang = lang;
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setListening(true);
      };

      recognition.onresult = (event) => {
        const transcript = String(event?.results?.[0]?.[0]?.transcript || "").trim();
        if (!transcript) return;
        if (inputEl) {
          inputEl.value = transcript;
        }
        const matchedFilter = detectVoiceFilter(transcript);
        onTranscript?.(transcript, matchedFilter);
      };

      recognition.onerror = (event) => {
        const code = event?.error || "unknown";
        setListening(false);
        if (code === "not-allowed" || code === "service-not-allowed") {
          onError?.("Microphone access was blocked. Allow microphone permission to use voice search.");
        }
      };

      recognition.onend = () => {
        setListening(false);
      };

      recognition.start();
    } catch {
      setListening(false);
      onError?.("Unable to start voice search in this browser.");
    }
  };

  setListening(false);
  buttonEl.addEventListener("click", handleClick);

  return {
    stop,
    isListening: () => listening,
    destroy() {
      stop();
      buttonEl.removeEventListener("click", handleClick);
    }
  };
}

export class VoiceNavigator {
  constructor({ muted = false, rate = 1.02, pitch = 1.0 } = {}) {
    this.muted = Boolean(muted);
    this.rate = rate;
    this.pitch = pitch;
    this.voice = null;
    this._onVoicesChanged = () => {
      this.voice = this.selectVoice();
    };

    if (this.isSupported()) {
      this.voice = this.selectVoice();
      if (typeof window.speechSynthesis.addEventListener === "function") {
        window.speechSynthesis.addEventListener("voiceschanged", this._onVoicesChanged);
      }
    }
  }

  isSupported() {
    return Boolean(
      typeof window !== "undefined" &&
        window.speechSynthesis &&
        typeof window.speechSynthesis.speak === "function" &&
        typeof window.SpeechSynthesisUtterance !== "undefined"
    );
  }

  selectVoice() {
    if (!this.isSupported() || typeof window.speechSynthesis.getVoices !== "function") {
      return null;
    }
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;

    const preferredMatchers = [
      (v) => /^en[-_]PH$/i.test(v.lang || ""),
      (v) => /^en[-_]US$/i.test(v.lang || "") && /google|aria|jenny|samantha|natural/i.test(v.name || ""),
      (v) => /^en[-_]US$/i.test(v.lang || ""),
      (v) => /^en[-_]GB$/i.test(v.lang || ""),
      (v) => /^en\b/i.test(v.lang || "")
    ];

    for (const match of preferredMatchers) {
      const found = voices.find(match);
      if (found) return found;
    }
    return voices[0] || null;
  }

  isMuted() {
    return this.muted;
  }

  setMuted(nextMuted) {
    this.muted = Boolean(nextMuted);
    if (this.muted) {
      this.cancel();
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  cancel() {
    if (this.isSupported() && typeof window.speechSynthesis.cancel === "function") {
      window.speechSynthesis.cancel();
    }
  }

  formatDistance(distanceKm) {
    const km = Number(distanceKm);
    if (!Number.isFinite(km) || km <= 0) return "";
    if (km >= 1) {
      const rounded = Math.round(km * 10) / 10;
      return `${rounded} ${rounded === 1 ? "kilometer" : "kilometers"}`;
    }
    const meters = Math.max(10, Math.round((km * 1000) / 10) * 10);
    return `${meters} meters`;
  }

  buildStartAnnouncement(facilityName, etaMinutes, firstStep) {
    const name = String(facilityName || "your destination").trim();
    const eta = Math.max(1, Math.round(Number(etaMinutes) || 1));
    const firstInstruction = typeof firstStep === "string"
      ? firstStep.trim()
      : String(firstStep?.instruction || "").trim();

    const parts = [
      `Starting route to ${name}.`,
      `Estimated arrival in ${eta} ${eta === 1 ? "minute" : "minutes"}.`
    ];
    if (firstInstruction) {
      parts.push(ensureSentence(firstInstruction));
    }
    return parts.join(" ");
  }

  buildStepAnnouncement(step) {
    if (!step) return "";
    const instruction = typeof step === "string"
      ? step.trim()
      : String(step.instruction || "").trim();
    if (!instruction) return "";

    const distanceText = typeof step === "object" ? this.formatDistance(step.distanceKm) : "";
    if (distanceText) {
      return `In ${distanceText}, ${ensureSentence(lowerFirst(instruction))}`;
    }
    return ensureSentence(instruction);
  }

  buildArrivalAnnouncement(facilityName) {
    const name = String(facilityName || "your destination").trim();
    return `You have arrived at ${name}.`;
  }

  speak(text, { interrupt = true } = {}) {
    const phrase = String(text || "").trim();
    if (this.muted || !phrase || !this.isSupported()) return false;

    if (interrupt) {
      this.cancel();
    }

    if (!this.voice) {
      this.voice = this.selectVoice();
    }

    const utterance = new window.SpeechSynthesisUtterance(phrase);
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    utterance.lang = this.voice?.lang || "en-PH";
    if (this.voice) {
      utterance.voice = this.voice;
    }

    window.speechSynthesis.speak(utterance);
    return true;
  }

  announceStart(facilityName, etaMinutes, firstStep) {
    return this.speak(this.buildStartAnnouncement(facilityName, etaMinutes, firstStep), {
      interrupt: true
    });
  }

  announceStep(step) {
    return this.speak(this.buildStepAnnouncement(step), { interrupt: true });
  }

  announceArrival(facilityName) {
    return this.speak(this.buildArrivalAnnouncement(facilityName), { interrupt: true });
  }

  destroy() {
    this.cancel();
    if (
      this.isSupported() &&
      typeof window.speechSynthesis.removeEventListener === "function"
    ) {
      window.speechSynthesis.removeEventListener("voiceschanged", this._onVoicesChanged);
    }
  }
}
