import type { CueEvent, Settings } from "../domain/model";
export class AudioCues {
  settings: Settings;
  context: AudioContext | null;
  sequence: number;
  background: GainNode | null = null;
  cueOscillators: OscillatorNode[] = [];
  constructor(settings: Settings) {
    this.settings = settings;
    this.context = null;
    this.sequence = 0;
  }
  voices() {
    return window.speechSynthesis?.getVoices?.() || [];
  }
  async activate() {
    window.speechSynthesis?.resume();
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.context ??= new AC();
      await this.context.resume();
      if (!this.background) {
        this.background = this.context.createGain();
        this.background.connect(this.context.destination);
        this.background.gain.value = 0;
        const oscillator = this.context.createOscillator();
        oscillator.frequency.value = 110;
        oscillator.connect(this.background);
        oscillator.start();
      }
      this.sync();
      return this.context.state === "running";
    } catch {
      return false;
    }
  }
  sync() {
    if (!this.background || !this.context) return;
    const gain =
      !this.settings.muted && this.settings.background ? 0.018 * this.settings.volume : 0;
    this.background.gain.setTargetAtTime(gain, this.context.currentTime, 0.15);
  }
  stop() {
    this.sequence++;
    window.speechSynthesis?.cancel();
    if (this.background && this.context)
      this.background.gain.setTargetAtTime(0, this.context.currentTime, 0.03);
    for (const oscillator of this.cueOscillators || []) {
      try {
        oscillator.stop();
      } catch {
        /* Already stopped. */
      }
    }
    this.cueOscillators = [];
  }
  cue(event: CueEvent, message: string, preview = false) {
    const p = this.settings;
    if (p.muted || (!preview && !p.events[event])) return;
    const token = ++this.sequence;
    if (this.background && this.context)
      this.background.gain.setTargetAtTime(0.002 * p.volume, this.context.currentTime, 0.025);
    const restore = () => {
      if (token === this.sequence) this.sync();
    };
    if (p.tones && this.context?.state === "running") {
      const oscillator = this.context.createOscillator(),
        gain = this.context.createGain();
      oscillator.frequency.value = event === "target" ? 880 : 660;
      gain.gain.setValueAtTime(p.volume * 0.12, this.context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.context.currentTime + 0.25);
      oscillator.connect(gain);
      gain.connect(this.context.destination);
      this.cueOscillators ??= [];
      this.cueOscillators.push(oscillator);
      oscillator.start();
      oscillator.stop(this.context.currentTime + 0.26);
      oscillator.onended = () => {
        this.cueOscillators = this.cueOscillators.filter((x) => x !== oscillator);
      };
    }
    if (p.speech && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(message);
      utterance.volume = p.volume;
      const voice = this.voices().find((v) => v.voiceURI === p.spokenVoice);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.onend = restore;
      utterance.onerror = restore;
      window.speechSynthesis.resume();
      window.speechSynthesis.speak(utterance);
    }
    setTimeout(restore, p.speech ? 8000 : 350);
  }
}
