import type { JSX } from "@solidjs/web";
import type { ViewContext } from "../ui/context";
export function createSettingsViews(context: () => ViewContext) {
  function settingsPage(): JSX.Element {
    const { backupInfo, damaged, data, escape, heading, icon, savedRaw, toggle, voiceOptions } =
      context();
    const p = data.settings;
    return (
      <>
        {heading("SETTINGS", "Preferences", "Tracking, audio, coach, and data options.")}
        {"\n    "}
        <div class={"settings-grid"}>
          <form id={"settings-form"} class={"panel settings-panel"}>
            <h2>{"Hands-free tracking"}</h2>
            <label class={"field"}>
              {"Rep input mode"}
              <select name={"mode"}>
                <option
                  value={"auto"}
                  {...(p.mode === "auto"
                    ? {
                        selected: true,
                      }
                    : {})}
                >
                  {"Automatic motion \xB7 manual fallback"}
                </option>
                <option
                  value={"manual"}
                  {...(p.mode === "manual"
                    ? {
                        selected: true,
                      }
                    : {})}
                >
                  {"Manual UP / DOWN"}
                </option>
              </select>
            </label>
            <label class={"field"}>
              {"Finish set after inactivity (seconds)"}
              <input
                name={"inactivity"}
                type={"number"}
                min={"0"}
                max={"30"}
                step={"any"}
                value={p.inactivity}
              />
            </label>
            <p class={"fine-print"}>
              {
                "Default: 3 seconds of stillness after a rep. Set 0 to disable. Rest ends the set. Rest counts upward until Resume or a completed rep starts the next set; the rest target is only a suggestion. The exercise never ends automatically; 6/5 and beyond are allowed. Keep the app visible and the phone securely attached."
              }
            </p>
            {"\n    "}
            <label class={"field"}>
              {"Rep sensitivity"}
              <input
                id={"sensitivity"}
                name={"sensitivity"}
                type={"range"}
                min={"0.75"}
                max={"2"}
                step={"0.05"}
                value={p.sensitivity}
              />
              <output id={"sensitivity-value"} for={"sensitivity"}>
                {p.sensitivity.toFixed(2)}
                {"x"}
              </output>
            </label>
            <p class={"fine-print"}>
              {
                "Default: 1.25x, slightly more sensitive than the original detector. Higher catches smaller movements but can count more noise. Stillness and rebound safeguards remain active. Tilting the phone out of its holder ends the set; hold it still for 1 second before every new set."
              }
            </p>
            {"\n    "}
            <h2>{"Audio & cues"}</h2>
            <p>{"Enable audio with a tap. Visual controls always work."}</p>
            {"\n    "}
            {toggle("muted", "Mute all app audio", p.muted)}
            {toggle("tones", "Short tones", p.tones)}
            {toggle("speech", "Spoken cues", p.speech)}
            {toggle("background", "App background focus tone", p.background)}
            {"\n    "}
            <label class={"field"}>
              {"Volume"}
              <input
                type={"range"}
                name={"volume"}
                min={"0"}
                max={"1"}
                step={"0.05"}
                value={p.volume}
              />
            </label>
            <label class={"field"}>
              {"Spoken voice"}
              <select name={"spokenVoice"} id={"spoken-voice"}>
                {voiceOptions()}
              </select>
            </label>
            <p class={"fine-print"}>
              {
                "Only voices exposed by this browser can be selected. Download enhanced voices in iPhone Accessibility speech settings, then reopen the app. Some downloaded voices may not be available to Safari. Voices marked online may use the browser's speech provider."
              }
            </p>
            <fieldset>
              <legend>{"Play cues for"}</legend>
              {Object.entries({
                start: "Workout start",
                set: "Set completion",
                rest: "Rest completion",
                target: "Target milestone",
                coach: "Coach messages",
              }).map(([k, label]) =>
                toggle(`event-${k}`, label, p.events[k as keyof typeof p.events]),
              )}
            </fieldset>
            <p class={"fine-print"}>
              {
                "App-controlled background audio ducks during cues and smoothly restores. Gym Bro cannot control music or audio in other apps."
              }
            </p>
            <button type={"button"} class={"button secondary"} data-action={"test-audio"}>
              {"Enable & test audio"}
            </button>
            {"\n    "}
            <h2 class={"settings-subheading"}>{"Coach instructions"}</h2>
            <label class={"field"}>
              {"Training goals"}
              <textarea name={"goals"} maxlength={"20000"}>
                {escape(p.goals)}
              </textarea>
            </label>
            <label class={"field"}>
              {"Global instructions"}
              <textarea
                name={"instructions"}
                maxlength={"20000"}
                placeholder={"What should your coach keep in mind?"}
              >
                {escape(p.instructions)}
              </textarea>
            </label>
            <p class={"fine-print"}>
              {
                "Changes save automatically. Voice volume also depends on your phone's media volume."
              }
            </p>
          </form>
          {"\n    "}
          <div>
            <section class={"panel settings-panel"}>
              <h2>{"Data & storage"}</h2>
              <p>
                {
                  "Exercises, workouts, preferences, instructions, and conversations are saved in this browser's IndexedDB. Older localStorage records migrate automatically after a successful save. No account, analytics, or cloud sync. Private browsing and clearing browser data can remove records."
                }
              </p>
              <p id={"backup-freshness"}>{escape(backupInfo().text)}</p>
              <div class={"button-stack"}>
                <button
                  class={"button secondary"}
                  data-action={"export"}
                  {...(damaged
                    ? {
                        disabled: true,
                      }
                    : {})}
                >
                  {icon("download")}
                  {" Export complete backup"}
                </button>
                {damaged && savedRaw !== undefined ? (
                  <button class={"button secondary"} data-action={"export-original"}>
                    {"Export unreadable original data"}
                  </button>
                ) : (
                  ""
                )}
                <label class={"button secondary file-label"}>
                  {icon("plus")}
                  {" Import backup"}
                  <input id={"import-file"} type={"file"} accept={".json,application/json"} />
                </label>
                <button class={"button secondary"} data-action={"persist-storage"}>
                  {"Request persistent storage"}
                </button>
              </div>
              <p class={"fine-print"}>
                {
                  "Imports are validated and previewed. Repeated merges do not duplicate previously imported records. Choose merge or replace, then explicitly confirm. Model files are not included in backups."
                }
              </p>
            </section>
            {"\n    "}
            <section class={"panel settings-panel"}>
              <h2>{"Install & offline"}</h2>
              <p>
                {
                  "Use Chrome's Install app, or Safari's Share \u2192 Add to Home Screen. Installation is optional, including for coaching. The coach requires usable WebGPU and enough device memory in both Safari and the installed app. After the first successful load, the workout app works offline. Motion requires HTTPS (localhost works for development)."
                }
              </p>
              <button class={"button secondary"} data-action={"install"}>
                {"Install Gym Bro"}
              </button>
            </section>
            {"\n    "}
            <section class={"panel settings-panel"}>
              <h2>{"Clear local content"}</h2>
              <p>
                {
                  "Download a backup before removing anything. Resetting restores the full base exercise library."
                }
              </p>
              <div class={"button-stack"}>
                <button class={"button secondary"} data-action={"clear-history"}>
                  {"Clear workout history"}
                </button>
                <button class={"button secondary"} data-action={"clear-conversation"}>
                  {"Clear coach conversation"}
                </button>
                <button class={"button danger"} data-action={"delete-all"}>
                  {"Reset all local data"}
                </button>
              </div>
            </section>
          </div>
        </div>
      </>
    );
  }
  function toggle(name: string, label: string, checked: boolean): JSX.Element {
    return (
      <label class={"toggle-row"}>
        <span>{label}</span>
        <input
          type={"checkbox"}
          name={name}
          {...(checked
            ? {
                checked: true,
              }
            : {})}
        />
        <span class={"toggle"} aria-hidden={"true"}></span>
      </label>
    );
  }
  function voiceOptions(): JSX.Element {
    const { audio, data, escape } = context();
    const voices = audio.voices(),
      selected = data.settings.spokenVoice || "";
    return (
      <>
        <option value={""}>{"Browser default"}</option>
        {selected && !voices.some((v) => v.voiceURI === selected) ? (
          <option value={escape(selected)} selected>
            {"Saved voice unavailable \xB7 using browser default"}
          </option>
        ) : (
          ""
        )}
        {voices.map((v) => (
          <option
            value={escape(v.voiceURI)}
            {...(selected === v.voiceURI
              ? {
                  selected: true,
                }
              : {})}
          >
            {escape(v.name)}
            {" \xB7 "}
            {escape(v.lang)}
            {v.localService ? "" : " · online"}
          </option>
        ))}
      </>
    );
  }
  return { settingsPage, toggle, voiceOptions };
}
