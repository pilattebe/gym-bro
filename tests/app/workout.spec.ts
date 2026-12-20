import assert from "node:assert/strict";
import { contains, expect, range, required, test, truthy, waitForSaved } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("first_rep_pause_load_and_multiple_sets", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(30, false, 10, true);
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "permissionRequests"), 1);
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  const rep = required(required(required((await self.state()).sessions[0]).sets[0]).reps[0]);
  assert.deepStrictEqual(rep.source, "motion");
  assert.ok(rep.duration >= 450);
  assert.ok(!contains(JSON.stringify(await self.state()), "samples"));
  await evaluateBrowser<unknown>(self.page, "cycle(3000)");
  await expect(self.page.locator("#rep-count")).toHaveText("2");
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  await expect(self.page.locator("#live-load")).toHaveText("34");
  await self.page.getByRole("button", { name: "Edit exact load", exact: true }).click();
  await self.page.getByLabel("Load (kg)", { exact: true }).fill("42.5");
  await self.page.getByRole("button", { name: "Apply load" }).click();
  await self.page.getByRole("button", { name: "Correct missed rep", exact: false }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await self.page.getByRole("button", { name: "Undo last rep", exact: false }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("0");
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.locator("#rep-count")).toHaveText(new RegExp("0:0[0-4]"));
  assert.ok(required((await self.state()).active).restRemaining > 25);
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  assert.deepStrictEqual(required(required((await self.state()).sessions[0]).sets[0]).load, 27.2);
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const r of required(required((await self.state()).sessions[0]).sets[0]).reps) {
            __collected.push(!contains(r, "load"));
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await evaluateBrowser<unknown>(self.page, "settle(18000);cycle(20000,2)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await self.finish();
  const saved = await self.state();
  assert.equal(saved.active ?? null, null);
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of required(saved.sessions[0]).sets) {
        __collected.push(s.load);
      }
      return __collected;
    })(),
    [27.2, 49.3],
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of required(saved.sessions[0]).sets) {
        __collected.push(s.reps.length);
      }
      return __collected;
    })(),
    [2, 1],
  );
  assert.notEqual(required(saved.sessions[0]).completedAt ?? null, null);
  await self.page.reload();
  await self.navigate("History");
  await expect(self.page.locator(".history-list")).toContainText("Seated Row");
});

test("history_rep_set_edits", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1000);cycle(3000)");
  await self.finish();
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.getByLabel("Actual load (kg)", { exact: true }).fill("32.5");
  await self.page.getByLabel("Rep 2 duration in seconds", { exact: true }).fill("1.25");
  await self.page.locator(".remove-rep input").first().check();
  await self.page.getByLabel("Add missed reps", { exact: false }).fill("1");
  await self.page.getByRole("button", { name: "Save corrections" }).click();
  const set_ = required(required((await self.state()).sessions[0]).sets[0]);
  assert.deepStrictEqual(set_.load, 32.5);
  assert.deepStrictEqual(set_.reps.length, 2);
  assert.deepStrictEqual(required(set_.reps[0]).duration, 1250);
  assert.deepStrictEqual(required(set_.reps[1]).source, "correction");
  await expect(self.page.locator(".rep-chips")).toContainText("#1");
  await expect(self.page.locator(".rep-chips")).not.toContainText("#3");
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.getByRole("button", { name: "Delete whole set" }).click();
  await expect(self.page.locator("dialog")).toContainText("Other sets remain");
  await self.page.getByRole("button", { name: "Delete set", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, []);
});

test("deleting_a_workout_removed_in_another_window_preserves_current_data", async ({ app }) => {
  await app.start(60, true);
  await app.manualRep();
  await app.finish();
  await waitForSaved(
    app.page,
    "async()=> (await savedState()).sessions[0].nextExercise?.status !== 'pending'",
  );
  await expect(app.page.locator("#save-status")).toHaveText("Saved on device");
  await app.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await app.page.getByRole("button", { name: "Delete whole set" }).click();
  await evaluateBrowser(
    app.page,
    `async()=>{
    const {Persistence}=await import('/src/services/persistence.ts');
    const persistence=new Persistence();
    await persistence.open();
    const data=await persistence.read();
    data.sessions=[];
    await persistence.replace(data);
    persistence.channel?.close();
    persistence.database.close();
  }`,
  );
  await expect(app.page.locator("#toast")).toContainText("Data changed in another window");
  await app.page.getByRole("button", { name: "Delete set", exact: true }).click();
  await expect(app.page.locator("#toast")).toContainText("This workout is no longer available");
  expect((await app.state()).sessions).toEqual([]);
});

test("reload_recovers_paused_workout", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await self.state();
  await self.page.reload();
  await expect(self.page.locator("#rep-count")).toHaveText("0:00");
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await expect(self.page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(self.page.locator("#live-status")).toContainText("Hold the phone still");
  await evaluateBrowser<unknown>(self.page, "settle(3000);cycle(5000)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
});

test("rest_target_does_not_resume_and_associated_exercise_deletion", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.start(1, false, 10, true);
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await self.page.waitForTimeout(1500);
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await expect(self.page.locator("#rep-count")).toHaveText("0:01");
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).active).phase, "tracking");
  assert.ok(required(required((await self.state()).sessions[0]).sets[0]).restTaken >= 1);
  await self.finish();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions.length, 1);
  await self.page.getByRole("button", { name: "Archived exercises", exact: true }).click();
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByRole("button", { name: "Permanently delete", exact: true }).click();
  await expect(self.page.locator("dialog")).toContainText("1 associated sessions");
  await self.page.getByRole("button", { name: "Permanently delete", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, []);
  assert.deepStrictEqual((await self.state()).exercises.length, 28);
});

test("manual_two_strokes_and_inactivity", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(30, true, 10, true);
  assert.deepStrictEqual(
    await evaluateBrowser<unknown>(self.page, "window.permissionRequests || 0"),
    0,
  );
  await self.page.getByRole("button", { name: "UP", exact: true }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("0");
  await self.page.waitForTimeout(3100);
  assert.deepStrictEqual(required((await self.state()).active).phase, "tracking");
  await self.page.getByRole("button", { name: "DOWN", exact: true }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  assert.deepStrictEqual(
    required(required(required((await self.state()).sessions[0]).sets[0]).reps[0]).source,
    "manual",
  );
  await waitForSaved(self.page, "async()=> (await savedState()).active.phase === 'rest'");
  assert.deepStrictEqual(required((await self.state()).active).plannedSets, 5);
  assert.equal(required((await self.state()).sessions[0]).completedAt ?? null, null);
  await self.manualRep();
  assert.deepStrictEqual(
    required((await self.state()).active).setIndex,
    1,
    String((await self.state()).active),
  );
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).sets[1]).reps.length,
    1,
  );
});

test("pause_rest_resume_and_beyond_target", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(10, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  assert.ok(truthy(required(required((await self.state()).sessions[0]).sets[0]).finished));
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await self.page.waitForTimeout(1100);
  await expect(self.page.locator("#rep-count")).toHaveText("0:01");
  await expect(
    self.page.getByRole("button", { name: "Finish workout", exact: true }),
  ).toBeVisible();
  await expect(self.page.getByRole("button", { name: "Rest", exact: true })).toHaveCount(0);
  for (const _ of range(5)) {
    await self.page.getByRole("button", { name: "Resume", exact: true }).click();
    await self.manualRep();
    await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  }
  await expect(self.page.locator(".live-heading")).toContainText("SET 6/5");
  assert.equal(required((await self.state()).sessions[0]).completedAt ?? null, null);
  await self.finish();
});

test("untouched_fractional_duration_removal", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.manualRep();
  await self.finish();
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.getByLabel("Rep 1 duration in seconds", { exact: true }).fill("1.23456789");
  await self.page.getByRole("button", { name: "Save corrections" }).click();
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.locator(".remove-rep input").last().check();
  await self.page.getByRole("button", { name: "Save corrections" }).click();
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).sets[0]).reps.length,
    1,
  );
  assert.ok(
    Math.abs(
      required(required(required((await self.state()).sessions[0]).sets[0]).reps[0]).duration -
        1234.56789,
    ) <= 0.0000001,
  );
});

test("fast_extension_hold_slow_return_rebound_regression", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    atTop: number;
    reps: unknown[];
  }>(
    self.page,
    `async ()=>{
          const {RepDetector}=await import('/src/services/detector.ts');
          const reps=[],d=new RepDetector(r=>reps.push(r));
          const values=[0,2.5,3,2,0,-2.5,-3,-1.5,0,.35,.5,0,...Array(12).fill(0),
            -.45,-.65,-.65,-.45,0,.4,.65,.65,.4,0,...Array(7).fill(0)];
          let atTop=0;
          values.forEach((x,i)=>{d.push({t:1000+i*80,x,y:0,z:0});if(i===23)atTop=reps.length;});
          return {atTop,reps};
        }`,
  );
  assert.deepStrictEqual(result.atTop, 0);
  assert.deepStrictEqual(result.reps.length, 1);
});

test("discard_current_and_saved_workout_preserves_library_and_history", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  const earlier = required((await self.state()).sessions[0]);
  const library = (await self.state()).exercises;
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Overview");
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions.length, 2);
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Discard workout", exact: true })
    .click();
  assert.equal((await self.state()).active ?? null, null);
  assert.deepStrictEqual((await self.state()).sessions, [earlier]);
  assert.deepStrictEqual((await self.state()).exercises, library);
  await self.page.locator(".session-row").click();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, [earlier]);
  await self.page.locator(".session-row").click();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  await self.state();
  await self.page.reload();
  assert.deepStrictEqual((await self.state()).sessions, []);
  assert.deepStrictEqual((await self.state()).exercises, library);
});

test("finish_during_zero_target_rest_does_not_add_a_set", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(0, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.waitForTimeout(1100);
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await expect(self.page.locator("#rep-count")).toHaveText("0:01");
  const active_time = required(required((await self.state()).sessions[0]).sets[0]).duration;
  await self.finish();
  const saved = required((await self.state()).sessions[0]);
  assert.deepStrictEqual(saved.sets.length, 1);
  assert.deepStrictEqual(required(saved.sets[0]).duration, active_time);
  assert.ok(required(saved.sets[0]).restTaken >= 1);
});

test("gyro_tilt_ends_set_before_removal_can_count_reps", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1200)");
  await evaluateBrowser<unknown>(self.page, "emitGyro(2500,250);emitGyro(2580,250)");
  const state = await self.state();
  assert.deepStrictEqual(required(state.active).phase, "rest");
  assert.ok(truthy(required(state.active).orientationStop));
  assert.ok(truthy(required(state.active).blocked));
  assert.deepStrictEqual(required(required(state.sessions[0]).sets[0]).reps.length, 1);
  await expect(self.page.locator("#live-status")).toContainText("Phone tilted");
  await evaluateBrowser<unknown>(self.page, "emitGyro(2660,250);cycle(3000)");
  assert.deepStrictEqual(required((await self.state()).sessions[0]).sets.length, 1);
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).sets[0]).reps.length,
    1,
  );
  await expect(
    self.page.getByRole("button", { name: "Finish workout", exact: true }),
  ).toBeVisible();
  await self.finish();
});

test("chat_declined_load_is_respected_in_set_review", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    output: {
      action: string;
      message: string;
      suggestions: {
        value: unknown;
      }[];
    };
    load: unknown;
  }>(
    self.page,
    `async()=>{
          const {defaults,makeSet}=await import('/src/domain/store.ts'),{LocalCoach}=await import('/src/services/coach.ts');
          const data=defaults(),e=data.exercises[0],date=new Date().toISOString();
          data.sessions=Array.from({length:2},(_,i)=>{
            const set=makeSet({target:1,load:e.load,rest:60});Object.assign(set,{finished:true,duration:1000,
              reps:[{id:'rep-'+i,at:1000,duration:1000,source:'manual',load:e.load,positions:[]}]});
            return {id:'workout-'+i,exerciseId:e.id,date,completedAt:date,sets:[set]};
          });
          data.conversation=[{role:'assistant',content:'Consider a load change.',date,suggestions:[{id:'decision',type:'load',
            exerciseId:e.id,value:Math.round((e.load+e.increment)*100)/100,reason:'Targets reached.',state:'denied',userResponse:'No, keep this load.',decidedAt:date}]}];
          const c=new LocalCoach();c.engine={};c.infer=async(m,s)=>({action:s.properties.action.enum.includes('increase')?'increase':'hold',
            reason:s.properties.reason.enum.includes('recent_decline')?'recent_decline':s.properties.reason.enum[0]});
          return {output:await c.afterSet(data,data.sessions[1].id,data.sessions[1].sets[0].id),load:e.load};
        }`,
  );
  assert.deepStrictEqual(result.output.action, "hold");
  assert.deepStrictEqual(required(result.output.suggestions[0]).value, result.load);
  assert.ok(contains(result.output.message, "declined"));
});

test("saved_next_step_is_reused_and_decisions_are_not_duplicated", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');window.nextCalls=0;
          LocalCoach.prototype.infer=async(messages,schema)=>{nextCalls++;return {exerciseIndex:schema.properties.exerciseIndex.enum[0]};};
        }`,
  );
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  const source = required((await self.state()).sessions[0]);
  const expected = required(source.nextExercise).message;
  const name = required(
    (
      await (async () => {
        const __collected = [];
        for (const e of (await self.state()).exercises) {
          if (e.id === required(source.nextExercise).exerciseId) {
            __collected.push(e.name);
          }
        }
        return __collected;
      })()
    )[0],
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "What should I do next?", exact: true }).click();
  await expect(self.page.locator(".messages .assistant").last()).toContainText(expected);
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "nextCalls"), 1);
  assert.deepStrictEqual(await self.page.locator(".coach-content .suggestion").count(), 1);
  await self.page.getByRole("button", { name: "Set up " + name, exact: true }).click();
  const accepted = await self.state();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const m of accepted.conversation) {
        for (const p of m["suggestions"] ?? []) {
          __collected.push(p.state);
        }
      }
      return __collected;
    })(),
    ["accepted"],
  );
  assert.deepStrictEqual(
    required(required(accepted.sessions[0]).nextExercise).response,
    "accepted",
  );
  assert.equal(accepted.active ?? null, null);
  await self.page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await self.page.getByRole("button", { name: "Choose another exercise", exact: true }).click();
  const denied = await self.state();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const m of denied.conversation) {
        for (const p of m["suggestions"] ?? []) {
          __collected.push(p.state);
        }
      }
      return __collected;
    })(),
    ["accepted", "denied"],
  );
  await self.page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await self.page.getByRole("button", { name: "What should I do next?", exact: true }).click();
  await waitForSaved(
    self.page,
    "async()=> (await savedState()).sessions[0].nextExercise.response === undefined",
  );
  assert.notDeepStrictEqual(
    required(required((await self.state()).sessions[0]).nextExercise).exerciseId,
    required(source.nextExercise).exerciseId,
  );
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "nextCalls"), 2);
  const changed = await evaluateBrowser<{
    calls: number;
    output: {
      setup: {
        load: unknown;
      };
    };
    expected: unknown;
  }>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts'),data=await savedState(),source=data.sessions[0];
          const e=data.exercises.find(e=>e.id===source.nextExercise.exerciseId);e.load+=1;
          let calls=0;const c=new LocalCoach();c.engine={};c.infer=async(m,s)=>{calls++;return {exerciseIndex:s.properties.exerciseIndex.enum[0]};};
          const output=await c.nextExercise(data);return {output,calls,expected:e.load};
        }`,
  );
  assert.deepStrictEqual(changed.calls, 1);
  assert.deepStrictEqual(changed.output.setup.load, changed.expected);
});

test("zero_rep_sets_never_enter_saved_history", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  assert.deepStrictEqual(required((await self.state()).sessions[0]).sets, []);
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.finish();
  const saved = await self.state();
  assert.deepStrictEqual(required(saved.sessions[0]).sets.length, 1);
  assert.deepStrictEqual(required(required(saved.sessions[0]).sets[0]).reps.length, 1);
  assert.ok(!contains(required(required(saved.sessions[0]).sets[0]), "effort"));
  await self.page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await self.navigate("Overview");
  await self.start(60, true, 10, true);
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  await self.page.getByLabel("How difficult was it?").selectOption("3");
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Finish workout", exact: true })
    .click();
  assert.deepStrictEqual((await self.state()).sessions.length, 1);
});

test("optional_effort_and_mandatory_exercise_difficulty", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.getByRole("button", { name: "Set effort (optional)", exact: true }).click();
  await self.page.getByLabel("Set effort (optional)").selectOption("7");
  await self.page.getByRole("button", { name: "Save effort", exact: true }).click();
  await self.finish();
  assert.deepStrictEqual(required(required((await self.state()).sessions[0]).sets[0]).effort, 7);
  assert.deepStrictEqual(required((await self.state()).sessions[0]).difficulty, 5);
  await expect(self.page.locator(".session-dialog")).toContainText("Set effort: 7/10");
});

test("rest_completion_cue_fires_once_without_starting_set", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {AudioCues}=await import('/src/services/audio.ts');
          window.cues=[];AudioCues.prototype.cue=function(kind){cues.push(kind)};
        }`,
  );
  await self.start(1, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await self.page.waitForFunction("cues.filter(kind=>kind==='rest').length === 1");
  await self.page.waitForTimeout(1200);
  assert.deepStrictEqual(
    await evaluateBrowser<unknown>(self.page, "cues.filter(kind=>kind==='rest').length"),
    1,
  );
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/rest-" + self.browserName + ".png")),
  });
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  assert.deepStrictEqual(
    await evaluateBrowser<unknown>(self.page, "cues.filter(kind=>kind==='rest').length"),
    1,
  );
});

test("load_changes_split_sets_and_rest_only_prepares_next_load", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  await expect(self.page.locator("#rep-count")).toHaveText("0");
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).active).setIndex, 1);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  let saved = await self.state();
  assert.deepStrictEqual(required(saved.active).phase, "rest");
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of required(saved.sessions[0]).sets) {
        __collected.push(s.load);
      }
      return __collected;
    })(),
    [27.2, 40.8],
  );
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  await self.finish();
  saved = await self.state();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of required(saved.sessions[0]).sets) {
        __collected.push(s.load);
      }
      return __collected;
    })(),
    [27.2, 40.8, 47.6],
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const s of required(saved.sessions[0]).sets) {
            for (const r of s.reps) {
              __collected.push(!contains(r, "load"));
            }
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  await expect(self.page.locator(".set-history").nth(2)).toContainText("47.6 kg");
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/set-load-history-" + self.browserName + ".png")),
  });
  await self.page.reload();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of required((await self.state()).sessions[0]).sets) {
        __collected.push(s.load);
      }
      return __collected;
    })(),
    [27.2, 40.8, 47.6],
  );
});

test("empty_workouts_removed_and_targeted_deletion_can_be_undone", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  const original = required((await self.state()).sessions[0]);
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.getByRole("button", { name: "Delete whole set", exact: true }).click();
  await self.page.getByRole("button", { name: "Delete set", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, []);
  await expect(self.page.locator(".session-row")).toHaveCount(0);
  await self.page.getByRole("button", { name: "Undo", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).sessions[0]).sets, original.sets);
  await expect(self.page.locator(".session-dialog")).toBeVisible();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  assert.deepStrictEqual((await self.state()).sessions, []);
  await self.page.getByRole("button", { name: "Undo", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).sessions[0]).id, original.id);
});
