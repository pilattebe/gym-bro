import type { AppContext } from "./context";
export function createSettingsController(
  context: () => AppContext,
): Pick<AppContext, "saveSettings"> {
  function saveSettings(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void {
    const { audio, detector, icon, save, state: runtime, views } = context();
    if (!input.checkValidity() || (input.type === "number" && input.value === "")) return;
    const p = runtime.data.settings,
      name = input.name;
    if (name.startsWith("event-") && input instanceof HTMLInputElement) {
      const event = name.slice(6);
      if (
        event === "start" ||
        event === "set" ||
        event === "rest" ||
        event === "target" ||
        event === "coach"
      )
        p.events[event] = input.checked;
    } else if (
      name === "muted" ||
      name === "tones" ||
      name === "speech" ||
      name === "background" ||
      name === "voice" ||
      name === "coachAutoLoad"
    ) {
      if (input instanceof HTMLInputElement) p[name] = input.checked;
    } else if (name === "volume" || name === "inactivity" || name === "sensitivity") {
      p[name] = Number(input.value);
    } else if (name === "instructions" || name === "goals" || name === "spokenVoice") {
      p[name] = input.value;
    } else if (name === "mode" && (input.value === "manual" || input.value === "auto")) {
      p.mode = input.value;
    } else return;
    if (name === "sensitivity") {
      detector.setSensitivity(p.sensitivity);
      detector.clearCycle();
      document.querySelector<HTMLInputElement>("#sensitivity-value")!.value =
        `${p.sensitivity.toFixed(2)}x`;
    }
    if (p.muted || runtime.data.active?.restPaused) audio.stop();
    else audio.sync();
    if (name === "muted") {
      const button = document.querySelector<HTMLButtonElement>(
        ".top-actions [data-action='mute']",
      )!;
      button.setAttribute("aria-label", p.muted ? "Unmute audio" : "Mute audio");
      views.mount(button, () => icon(p.muted ? "mute" : "sound"));
    }
    save(true, null);
  }
  return {
    saveSettings,
  };
}
