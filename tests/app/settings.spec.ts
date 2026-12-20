import assert from "node:assert/strict";
import { expect, required, test, truthy, waitForSaved } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("audio_duck_restore_and_pause_cancellation", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Settings");
  await self.page.getByRole("button", { name: "Enable & test audio" }).click();
  const result = await evaluateBrowser<{
    ducked: number;
    restored: number;
    stopped: number;
    ok: unknown;
  }>(
    self.page,
    `async () => {
          const {AudioCues}=await import('/src/services/audio.ts');
          const p=(await savedState()).settings;p.background=true;p.speech=false;
          const audio=new AudioCues(p),ok=await audio.activate();
          if(!ok)return {ok:false};
          audio.sync();const full=audio.background.gain.value;
          audio.cue('start','Ready');await new Promise(r=>setTimeout(r,140));const ducked=audio.background.gain.value;
          await new Promise(r=>setTimeout(r,600));const restored=audio.background.gain.value;
          audio.cue('start','Ready');audio.stop();await new Promise(r=>setTimeout(r,500));const stopped=audio.background.gain.value;
          await audio.context.close();
          return {ok,full,ducked,restored,stopped};
        }`,
  );
  assert.ok(truthy(result.ok));
  assert.ok(result.ducked < result.restored);
  assert.ok(result.stopped < 0.0001);
});

test("settings_audio_and_delete_all_confirmation", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Settings");
  await self.page.getByLabel("Spoken cues", { exact: true }).check();
  await self.page
    .getByLabel("Global instructions", { exact: true })
    .fill("Only meaningful milestones.");
  assert.ok(truthy((await self.state()).settings.speech));
  assert.deepStrictEqual((await self.state()).settings.instructions, "Only meaningful milestones.");
  await self.page.getByRole("button", { name: "Enable & test audio" }).click();
  await self.page.getByRole("button", { name: "Reset all local data", exact: true }).click();
  await expect(self.page.locator("dialog")).toContainText("Export a backup first");
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
  await self.page.getByRole("button", { name: "Reset all local data", exact: true }).click();
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Reset all local data", exact: true })
    .click();
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
  await self.page.reload();
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
});

test("remaining_settings_and_history_controls", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("History");
  await self.page
    .locator("#history-exercise")
    .selectOption(required((await self.state()).sessions[0]).exerciseId);
  await self.page
    .getByLabel("Date", { exact: true })
    .fill(required((await self.state()).sessions[0]).date.slice(0, 10));
  await self.page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await self.navigate("Settings");
  for (const label of [
    "Mute all app audio",
    "Short tones",
    "Spoken cues",
    "App background focus tone",
    "Workout start",
    "Set completion",
    "Rest completion",
    "Target milestone",
    "Coach messages",
  ]) {
    const control = self.page.getByLabel(label, { exact: true });
    await control.setChecked(!(await control.isChecked()));
  }
  await self.page.getByLabel("Rep input mode").selectOption("manual");
  await self.page.getByLabel("Finish set after inactivity", { exact: false }).fill("0");
  await self.page.getByLabel("Volume", { exact: true }).press("Home");
  await self.page.getByLabel("Training goals").fill("Train consistently.");
  assert.deepStrictEqual((await self.state()).settings.mode, "manual");
  assert.deepStrictEqual((await self.state()).settings.inactivity, 0);
  await self.page.getByRole("button", { name: "Request persistent storage" }).click();
  await self.page.getByRole("button", { name: "Install Gym Bro" }).click();
  await self.page.getByRole("button", { name: "Clear coach conversation" }).click();
  await self.page.getByRole("button", { name: "Clear conversation", exact: true }).click();
  const before = (await self.state()).exercises;
  await self.page.getByRole("button", { name: "Clear workout history" }).click();
  await self.page.getByRole("button", { name: "Clear history", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, []);
  assert.deepStrictEqual((await self.state()).exercises, before);
  await self.page.getByRole("button", { name: "Unmute audio", exact: true }).click();
  await self.page.getByRole("button", { name: "Mute audio", exact: true }).click();
});

test("settings_autosave_without_blur_or_submit", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await expect(self.page.locator(".topbar")).not.toContainText("LOCAL-FIRST");
  await self.navigate("Settings");
  await expect(self.page.getByRole("button", { name: "Save preferences" })).toHaveCount(0);
  const volume = self.page.getByLabel("Volume", { exact: true });
  await volume.press("End");
  assert.deepStrictEqual((await self.state()).settings.volume, 1);
  await self.page.getByLabel("Spoken cues", { exact: true }).uncheck();
  assert.ok(!truthy((await self.state()).settings.speech));
  await self.page.getByLabel("Rep input mode").selectOption("manual");
  assert.deepStrictEqual((await self.state()).settings.mode, "manual");
  const instructions = self.page.getByLabel("Global instructions", { exact: true });
  await instructions.fill("Keep advice brief.");
  await expect(instructions).toBeFocused();
  assert.deepStrictEqual((await self.state()).settings.instructions, "Keep advice brief.");
  const inactivity = self.page.getByLabel("Finish set after inactivity", { exact: false });
  await inactivity.fill("40");
  assert.deepStrictEqual((await self.state()).settings.inactivity, 3);
  await inactivity.fill("");
  assert.deepStrictEqual((await self.state()).settings.inactivity, 3);
  await inactivity.fill("2.5");
  assert.deepStrictEqual((await self.state()).settings.inactivity, 2.5);
  await self.page.getByLabel("Mute all app audio", { exact: true }).check();
  await expect(self.page.getByRole("button", { name: "Unmute audio", exact: true })).toBeVisible();
  await self.page.reload();
  await self.navigate("Settings");
  await expect(volume).toHaveValue("1");
  await expect(
    self.page.getByRole("textbox", { name: "Global instructions", exact: true }),
  ).toHaveValue("Keep advice brief.");
  assert.deepStrictEqual((await self.state()).settings.inactivity, 2.5);
  await expect(self.page.locator("#main")).toContainText(
    "Installation is optional, including for coaching.",
  );
});

test("speech_uses_autosaved_volume_without_running_web_audio", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          window.spoken=[];
          Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
            cancel(){},resume(){window.speechResumed=true;},
            speak(utterance){spoken.push({text:utterance.text,volume:utterance.volume});}
          }});
        }`,
  );
  await self.navigate("Settings");
  await self.page.getByLabel("Volume", { exact: true }).press("End");
  await self.page.getByLabel("Workout start", { exact: true }).uncheck();
  await self.page.getByRole("button", { name: "Enable & test audio" }).click();
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "spoken[0].volume"), 1);
  assert.ok(truthy(await evaluateBrowser<unknown>(self.page, "speechResumed")));
  const result = await evaluateBrowser<
    {
      volume: unknown;
      text: unknown;
    }[]
  >(
    self.page,
    `async()=>{
          const {AudioCues}=await import('/src/services/audio.ts');
          const p=(await savedState()).settings;
          const audio=new AudioCues(p);
          audio.context={state:'suspended'};
          p.volume=.25;audio.cue('set','Quiet cue');
          p.volume=1;audio.cue('set','Loud cue');
          p.muted=true;audio.cue('set','Muted cue');
          p.muted=false;p.speech=false;audio.cue('set','Disabled speech');
          return spoken;
        }`,
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const item of result) {
        __collected.push(item.volume);
      }
      return __collected;
    })(),
    [1, 0.25, 1],
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const item of result) {
        __collected.push(item.text);
      }
      return __collected;
    })(),
    ["Ready when you are.", "Quiet cue", "Loud cue"],
  );
});

test("voice_selection_delayed_list_and_unavailable_fallback", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.page.addInitScript(`(()=>{
          window.browserVoices=[];window.spoken=[];
          window.testSpeech=new EventTarget();
          Object.assign(testSpeech,{getVoices:()=>browserVoices,cancel(){},resume(){},
            speak(u){spoken.push({voice:u.voice?.voiceURI || null,lang:u.lang || null});}});
          Object.defineProperty(window,'speechSynthesis',{value:testSpeech,configurable:true});
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
        })();`);
  await self.page.reload();
  await self.navigate("Settings");
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          browserVoices=[{voiceURI:'enhanced-en',name:'Enhanced English',lang:'en-GB',localService:true}];
          testSpeech.dispatchEvent(new Event('voiceschanged'));
        }`,
  );
  await self.page
    .getByRole("combobox", { name: "Spoken voice", exact: true })
    .selectOption("enhanced-en");
  assert.deepStrictEqual((await self.state()).settings.spokenVoice, "enhanced-en");
  assert.ok(!truthy((await self.state()).settings.voice));
  await self.page.getByRole("button", { name: "Enable & test audio" }).click();
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "spoken[0]"), {
    voice: "enhanced-en",
    lang: "en-GB",
  });
  await self.page.reload();
  await self.navigate("Settings");
  await expect(self.page.getByRole("combobox", { name: "Spoken voice", exact: true })).toHaveValue(
    "enhanced-en",
  );
  await expect(
    self.page.getByRole("combobox", { name: "Spoken voice", exact: true }),
  ).toContainText("Saved voice unavailable");
  await self.page.getByRole("button", { name: "Enable & test audio" }).click();
  assert.equal((await evaluateBrowser<unknown>(self.page, "spoken[0].voice")) ?? null, null);
  await self.page.getByRole("combobox", { name: "Spoken voice", exact: true }).selectOption("");
  assert.deepStrictEqual((await self.state()).settings.spokenVoice, "");
});

test("failed_history_save_survives_settings_save_until_full_retry", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await waitForSaved(
    self.page,
    "async()=> {const s=(await savedState()).sessions[0];return s?.nextExercise?.status && s.nextExercise.status !== 'pending'}",
  );
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          const put=IDBObjectStore.prototype.put;window.restoreAuditStorage=()=>{IDBObjectStore.prototype.put=put};
          IDBObjectStore.prototype.put=function(...args){if(this.name==='sessions')throw new Error('Simulated history failure');return put.apply(this,args)};
        }`,
  );
  await self.page.getByLabel("Actual load (kg)", { exact: true }).fill("50");
  await self.page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(self.page.locator("#storage-warning")).toContainText("could not be saved");
  await self.navigate("Settings");
  await self.page
    .getByRole("textbox", { name: "Training goals" })
    .fill("Retry the complete workout too");
  await self.state();
  await expect(self.page.locator("#save-status")).toHaveText("Unsaved changes");
  assert.deepStrictEqual(required(required((await self.state()).sessions[0]).sets[0]).load, 27.2);
  await evaluateBrowser<unknown>(self.page, "restoreAuditStorage()");
  await self.page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await expect(self.page.locator("#save-status")).toHaveText("Saved on device");
  const saved = await self.state();
  assert.deepStrictEqual(required(required(saved.sessions[0]).sets[0]).load, 50);
  assert.deepStrictEqual(saved.settings.goals, "Retry the complete workout too");
  await self.page.reload();
  await self.navigate("History");
  await expect(self.page.locator(".session-load")).toContainText("50");
});
