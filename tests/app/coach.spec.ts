import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  contains,
  expect,
  PHONE_VIEWPORTS,
  required,
  test,
  truthy,
  waitForSaved,
} from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("no_webgpu_voice_fallback_and_allowlist", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    "Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})",
  );
  await self.navigate("Coach");
  await expect(self.page.getByRole("button", { name: "Retry local coach" })).toHaveCount(0);
  await expect(self.page.locator(".model-notice")).toContainText("saved workout data");
  await self.page.getByRole("textbox", { name: "Message your coach" }).fill("Plan a session");
  await self.page.getByRole("button", { name: "Send message" }).click();
  await expect(self.page.locator(".messages")).toContainText("Full-body session");
  await expect(self.page.locator(".suggestion")).toContainText("Full-body session");
  const result = await evaluateBrowser<{
    rejected: number;
    context: {
      history: unknown[];
    };
  }>(
    self.page,
    `async () => {
          const {checkSuggestions,context}=await import('/src/services/coach.ts');
          const data=(await savedState());const id=data.exercises[0].id;
          const valid=checkSuggestions({message:'Hold load.',suggestions:[{type:'load',exerciseId:id,value:35,reason:'Recorded target not reached.'}]},data.exercises);
          let rejected=0;
          for(const suggestion of [{type:'delete',exerciseId:id},{type:'load',exerciseId:id,value:-1,reason:'bad'},{type:'plan',items:[{exerciseId:'unknown',sets:3,target:10,load:30,rest:60}]}]){
            try{checkSuggestions({message:'x',suggestions:[suggestion]},data.exercises)}catch{rejected++}
          }
          return {rejected,valid,context:context(data)};
        }`,
  );
  assert.deepStrictEqual(result.rejected, 3);
  assert.deepStrictEqual(result.context.history, []);
  await evaluateBrowser<unknown>(
    self.page,
    "window.SpeechRecognition=undefined;window.webkitSpeechRecognition=undefined",
  );
  await self.page.getByRole("button", { name: "Dictate coach message" }).click();
  await expect(self.page.locator("#toast")).toContainText("Type your message");
});

test("coach_plan_requires_explicit_acceptance", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `async () => {
          Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({})},configurable:true});
          const {LocalCoach}=await import('/src/services/coach.ts');
          const data=(await savedState()),id=data.exercises[0].id;
          LocalCoach.prototype.enable=async function(){this.engine={};};
          LocalCoach.prototype.ask=async function(){
            await new Promise(r=>setTimeout(r,300));
            return {message:'A three-set session, based on your library.',suggestions:[{type:'plan',items:[{exerciseId:id,sets:3,target:8,load:30,rest:45}]}]};
          };
        }`,
  );
  await self.navigate("Coach");
  assert.deepStrictEqual((await self.state()).plan, []);
  await expect(self.page.locator(".badge")).toHaveText("ON-DEVICE");
  await self.page.getByRole("textbox", { name: "Message your coach" }).fill("Plan a session");
  await self.page.getByRole("button", { name: "Send message" }).click();
  await expect(self.page.locator(".suggestion")).toContainText("3 × 8");
  assert.deepStrictEqual((await self.state()).plan, []);
  assert.equal((await self.state()).active ?? null, null);
  await self.page.getByRole("button", { name: "Accept suggestion" }).click();
  await expect(self.page.locator("dialog")).toContainText("will not start a workout");
  await self.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).plan[0]).sets, 3);
  assert.equal((await self.state()).active ?? null, null);
  await self.page.getByRole("button", { name: "Start session", exact: true }).click();
  await self.page.getByRole("button", { name: "Set up", exact: false }).click();
  await expect(self.page.getByLabel("Target reps", { exact: true })).toHaveValue("8");
  await expect(self.page.getByLabel("Starting load (kg)", { exact: true })).toHaveValue("30");
  await self.page.getByRole("button", { name: "Start workout", exact: true }).click();
  await evaluateBrowser<unknown>(self.page, "settle();cycle(1000)");
  await self.page.getByRole("button", { name: "Ask coach", exact: false }).click();
  await self.page.getByLabel("Message", { exact: true }).fill("Review my recorded progress.");
  await self.page.locator("dialog").getByRole("button", { name: "Ask coach", exact: true }).click();
  await evaluateBrowser<unknown>(self.page, "cycle(3000)");
  await waitForSaved(
    self.page,
    "async()=> (await savedState()).conversation.filter(m=>m.role==='assistant').length === 2",
  );
  await expect(self.page.locator("#rep-count")).toHaveText("2");
});

test("coach_stale_response_and_live_context", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    stale: unknown;
    busy: unknown;
  }>(
    self.page,
    `async () => {
          const {LocalCoach}=await import('/src/services/coach.ts'),{defaults}=await import('/src/domain/store.ts');
          const coach=new LocalCoach();let resolve;
          coach.engine={chat:{completions:{create:()=>new Promise(r=>resolve=r)}}};
          const pending=coach.ask('Give advice',defaults());await new Promise(r=>setTimeout(r,0));coach.invalidate();
          resolve({choices:[{message:{content:'{"message":"stale","suggestions":[]}'}}]});
          return {stale:await pending,busy:coach.busy};
        }`,
  );
  assert.equal(result.stale ?? null, null);
  assert.ok(!truthy(result.busy));
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await self.state();
  let summary = await evaluateBrowser<{
    history: {
      sets: {
        reps: {
          number: number;
          duration: number;
        }[];
      }[];
    }[];
  }>(
    self.page,
    "async () => { const {context}=await import('/src/services/coach.ts');return context((await savedState())); }",
  );
  const rep = required(required(required(summary.history[0]).sets[0]).reps[0]);
  assert.deepStrictEqual(rep.number, 1);
  assert.ok(rep.duration > 0);
  await self.page.getByRole("button", { name: "Undo last rep", exact: false }).click();
  await self.state();
  summary = await evaluateBrowser<{
    history: {
      sets: {
        reps: {
          number: number;
          duration: number;
        }[];
      }[];
    }[];
  }>(
    self.page,
    "async () => { const {context}=await import('/src/services/coach.ts');return context((await savedState())); }",
  );
  assert.deepStrictEqual(required(summary.history[0]).sets, []);
});

test("after_set_coach_accept_deny_and_voice", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await self.start(60, true, 1, true);
  await self.manualRep();
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "setCalls.length"), 0);
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await self.page.getByRole("button", { name: "Accept", exact: true }).click();
  const set_ = required(required((await self.state()).sessions[0]).sets[0]);
  assert.deepStrictEqual(set_.load, 27.2);
  assert.deepStrictEqual(required(required(set_.coach).suggestions[0]).state, "accepted");
  assert.deepStrictEqual(required((await self.state()).active).load, 34);
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "setCalls.length"), 1);
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.getByRole("button", { name: "Decline", exact: true })).toBeVisible();
  await evaluateBrowser<unknown>(
    self.page,
    `() => {window.SpeechRecognition=class{
          constructor(){window.voiceRecognition=this;}start(){window.voiceStarts=(window.voiceStarts||0)+1;}abort(){}
        };}`,
  );
  await self.page.getByRole("button", { name: "Voice yes / no", exact: false }).click();
  await expect(self.page.locator("dialog")).toContainText("speech provider");
  await self.page.getByRole("button", { name: "Enable voice", exact: true }).click();
  await evaluateBrowser<unknown>(
    self.page,
    "voiceRecognition.onresult({results:[[{transcript:'no thanks'}]]})",
  );
  const decision = required(
    required(required(required((await self.state()).sessions[0]).sets[1]).coach).suggestions[0],
  );
  assert.deepStrictEqual(decision.state, "denied");
  assert.deepStrictEqual(decision.userResponse, "no thanks");
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await evaluateBrowser<unknown>(
    self.page,
    "voiceRecognition.onresult({results:[[{transcript:'yes please'}]]})",
  );
  assert.deepStrictEqual(
    required(
      required(required(required((await self.state()).sessions[0]).sets[2]).coach).suggestions[0],
    ).state,
    "accepted",
  );
  await self.page.getByRole("button", { name: "Stop voice", exact: false }).click();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await self.page.getByRole("button", { name: "Decline", exact: true }).click();
  assert.deepStrictEqual(
    required(
      required(required(required((await self.state()).sessions[0]).sets[3]).coach).suggestions[0],
    ).state,
    "denied",
  );
  await self.finish();
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "setCalls.length"), 4);
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Settings");
  const infoPromise = self.page.waitForEvent("download");
  await self.page.getByRole("button", { name: "Export complete backup" }).click();
  const info = await infoPromise;
  assert.ok(contains(await readFile(await info.path(), "utf8"), "no thanks"));
});

test("model_removal_and_dictation_consent", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await self.navigate("Coach");
  await evaluateBrowser<unknown>(
    self.page,
    "() => {window.SpeechRecognition=class{constructor(){window.dictation=this;}start(){}abort(){}};}",
  );
  await self.page.getByRole("button", { name: "Dictate coach message" }).click();
  await self.page.getByRole("button", { name: "Enable dictation", exact: true }).click();
  await evaluateBrowser<unknown>(
    self.page,
    "dictation.onresult({results:[[{transcript:'Hold this load.'}]]})",
  );
  await expect(self.page.getByRole("textbox", { name: "Message your coach" })).toHaveValue(
    "Hold this load.",
  );
  await self.navigate("Settings");
  await expect(self.page.getByRole("button", { name: "Remove downloaded model" })).toHaveCount(0);
});

test("question_queued_during_set_inference_is_answered", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async()=>({message:'Queued question answered.',suggestions:[]});
        }`,
  );
  await self.start(60, true, 1, true);
  await self.manualRep();
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          document.querySelector('[data-action="finish-set"]').click();
          document.querySelector('[data-action="live-coach"]').click();
          document.querySelector('#live-coach-message').value='Review this set.';
          document.querySelector('#live-coach-form').requestSubmit();
        }`,
  );
  await waitForSaved(
    self.page,
    "async()=> (await savedState()).conversation.some(m=>m.content==='Queued question answered.')",
  );
  assert.deepStrictEqual(await evaluateBrowser<unknown>(self.page, "setCalls.length"), 1);
});

test("accepted_next_load_does_not_rewrite_started_set", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await self.start(60, true, 1, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  await self.manualRep();
  await self.page.getByRole("button", { name: "Accept", exact: true }).click();
  assert.deepStrictEqual(required(required((await self.state()).sessions[0]).sets[1]).load, 27.2);
  assert.deepStrictEqual(required((await self.state()).active).load, 27.2);
  assert.deepStrictEqual(required((await self.state()).active).nextLoad, 34);
  await self.finish();
  const profile = required(
    (
      await (async () => {
        const __collected = [];
        for (const e of (await self.state()).exercises) {
          if (e.name === "Seated Row") {
            __collected.push(e);
          }
        }
        return __collected;
      })()
    )[0],
  );
  assert.deepStrictEqual(profile.load, 27.2);
});

test("finish_difficulty_required_saved_and_in_coach_context", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).active).phase, "rest");
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Finish workout", exact: true })
    .click();
  assert.equal(required((await self.state()).sessions[0]).completedAt ?? null, null);
  await self.page.getByLabel("How difficult was it?").selectOption("10");
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Finish workout", exact: true })
    .click();
  await expect(self.page.locator(".session-dialog")).toContainText("Difficulty: 10/10");
  const result = await evaluateBrowser<{
    full: {
      history: {
        difficulty: number;
      }[];
    };
    prompt: {
      recentWork: {
        difficulty: number;
      }[];
    };
    rejected: number;
  }>(
    self.page,
    `async()=>{
          const data=(await savedState());
          const {validate}=await import('/src/domain/store.ts'),{context,promptContext}=await import('/src/services/coach.ts');
          validate(data);const full=context(data),prompt=promptContext(data);
          let rejected=0;
          for(const value of [0,11,1.5,'hard']){
            const invalid=structuredClone(data);invalid.sessions[0].difficulty=value;
            try{validate(invalid)}catch{rejected++}
          }
          return {full,prompt,rejected};
        }`,
  );
  assert.deepStrictEqual(required(result.full.history[0]).difficulty, 10);
  assert.deepStrictEqual(required(result.prompt.recentWork[0]).difficulty, 10);
  assert.deepStrictEqual(result.rejected, 4);
  await self.page.reload();
  assert.deepStrictEqual(required((await self.state()).sessions[0]).difficulty, 10);
  await self.navigate("History");
  await self.page.locator(".session-row").click();
  await expect(self.page.locator(".session-dialog")).toContainText("Difficulty: 10/10");
});

test("coach_actions_answers_and_silent_mobile_layout", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await self.navigate("Coach");
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.infer=async function(messages,schema){
            if(schema.properties.exerciseIndex)return {exerciseIndex:schema.properties.exerciseIndex.enum[0]};
            return Object.fromEntries(Object.entries(schema.properties).map(([key,p])=>[key,key==='extras'?[]:p.enum[0]]));
          };
        }`,
  );
  await expect(self.page.locator(".coach-welcome")).toContainText("Ask about your training");
  for (const [name, answer] of [
    ["Plan my session", "Full-body session"],
    ["Review my progress", "No completed sets"],
    ["Review my last set", "Record a completed set"],
    ["What should I do next?", "Try "],
  ]) {
    await self.page.getByRole("button", { name: required(name), exact: true }).click();
    await expect(self.page.locator(".messages")).toContainText(required(answer));
  }
  assert.equal((await self.state()).active ?? null, null);
  await self.page.getByRole("textbox", { name: "Message your coach" }).fill("What can I ask?");
  await self.page.getByRole("button", { name: "Send message" }).click();
  await expect(self.page.locator(".messages")).toContainText("unless you accept a suggestion");
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const m of (await self.state()).conversation) {
            __collected.push(m.content.trim());
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  await expect(self.page.locator("#toast")).not.toBeVisible();
  for (const [width, height, top, bottom, side] of PHONE_VIEWPORTS) {
    await self.phoneViewport(width, height, top, bottom, side);
    const nav = required(await self.page.locator(".mobile-nav").boundingBox());
    for (const control of [
      self.page.getByRole("textbox", { name: "Message your coach" }),
      self.page.getByRole("button", { name: "Send message" }),
    ]) {
      const box = required(await control.boundingBox());
      assert.ok(box.y >= top);
      assert.ok(box.y + box.height <= nav.y);
      assert.ok(box.x >= side);
      assert.ok(box.x + box.width <= width - side);
      assert.ok(box.height >= 44);
    }
  }
  const silent = await evaluateBrowser<number>(
    self.page,
    `async()=>{
          const context=new AudioContext();const gain=context.destination.gain.value;
          await context.close();return gain;
        }`,
  );
  assert.deepStrictEqual(silent, 0);
});

test("next_exercise_after_finish_plan_accept_and_alternative", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Your proposed session.',suggestions:[{type:'plan',
            items:['Seated Row','Lat Pulldown'].map(name=>({exerciseId:d.exercises.find(e=>e.name===name).id,
              sets:4,target:8,load:40.8,rest:90}))}]});
          LocalCoach.prototype.infer=async(messages,schema)=>({exerciseIndex:schema.properties.exerciseIndex.enum[0]});
        }`,
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  await self.page.getByRole("button", { name: "Accept suggestion" }).click();
  await self.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await self.start(60, true, 10, true);
  await self.page.getByRole("button", { name: "UP", exact: true }).click();
  await self.page.getByRole("button", { name: "DOWN", exact: true }).click();
  await self.finish();
  await expect(self.page.locator("dialog .next-exercise")).toContainText("Next in your plan");
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).nextExercise).status,
    "ready",
  );
  assert.equal((await self.state()).active ?? null, null);
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Set up Lat Pulldown", exact: true })
    .click();
  await expect(self.page.getByLabel("Starting load (kg)", { exact: true })).toHaveValue("40.8");
  await expect(self.page.getByLabel("Target reps", { exact: true })).toHaveValue("8");
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).nextExercise).response,
    "accepted",
  );
  assert.equal((await self.state()).active ?? null, null);
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.page.reload();
  await self.navigate("History");
  await self.page.locator('[data-action="session"]').first().click();
  await expect(self.page.locator("dialog .next-exercise")).toContainText("You accepted");
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Choose another exercise" })
    .click();
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).nextExercise).response,
    "declined",
  );
  assert.equal((await self.state()).active ?? null, null);
});

test("accepted_plan_keeps_last_item_and_finishes_explicitly", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async(message,d)=>({message:'One planned exercise.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Seated Row').id,sets:3,target:8,load:30,rest:45}]}]});
        }`,
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  await self.page.getByRole("button", { name: "Accept suggestion" }).click();
  await self.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  const accepted = await self.state();
  await self.start(60, true, 10, true);
  const active = await self.state();
  assert.deepStrictEqual(active.plan.length, 1);
  assert.deepStrictEqual(required(active.plan[0]).state, "active");
  assert.deepStrictEqual(required(active.sessions[0]).planId, required(accepted.planSession).id);
  assert.equal(active.planSession?.proposalId, accepted.planSession?.proposalId);
  assert.deepStrictEqual(required(active.sessions[0]).planItemId, required(accepted.plan[0]).id);
  await self.page.getByRole("button", { name: "UP", exact: true }).click();
  await self.page.getByRole("button", { name: "DOWN", exact: true }).click();
  await self.state();
  await self.page.reload();
  assert.deepStrictEqual(required((await self.state()).plan[0]).state, "active");
  await self.finish();
  await expect(self.page.locator("dialog .next-exercise")).toContainText(
    "No exercises remain in your plan",
  );
  assert.deepStrictEqual(required((await self.state()).plan[0]).state, "completed");
  await self.navigate("Overview");
  await self.page.reload();
  assert.deepStrictEqual(
    required((await self.state()).planSession).id,
    required(accepted.planSession).id,
  );
  await expect(self.page.locator(".gym-session")).toContainText("1/1 exercises completed");
  await self.page.getByRole("button", { name: "Finish session", exact: true }).click();
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(required((await self.state()).planSession).completedAt ?? null, null);
  await self.page.getByRole("button", { name: "Finish session", exact: true }).click();
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Finish session", exact: true })
    .click();
  await expect(self.page.locator(".gym-session")).toContainText("completed");
  await self.page.reload();
  assert.notEqual(required((await self.state()).planSession).completedAt ?? null, null);
  const result = await evaluateBrowser<{
    suggestions: unknown[];
  }>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');return new LocalCoach().nextExercise(await savedState());
        }`,
  );
  assert.deepStrictEqual(result.suggestions, []);
  assert.deepStrictEqual((await self.state()).sessions.length, 1);
});

test("plan_discard_restores_pending_and_completion_skips_remaining", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Two planned exercises.',suggestions:[{type:'plan',
            items:['Seated Row','Lat Pulldown'].map(name=>({exerciseId:d.exercises.find(e=>e.name===name).id,sets:3,target:8,load:30,rest:45}))}]});
        }`,
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  await self.page.getByRole("button", { name: "Accept suggestion" }).click();
  await self.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await self.start(60, true, 10, true);
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Discard workout", exact: true }).click();
  assert.deepStrictEqual(required((await self.state()).plan[0]).state, "pending");
  assert.deepStrictEqual((await self.state()).sessions, []);
  await self.navigate("Overview");
  await self.page.getByRole("button", { name: "Finish session", exact: true }).click();
  await self.page
    .locator("dialog")
    .getByRole("button", { name: "Finish session", exact: true })
    .click();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const i of (await self.state()).plan) {
        __collected.push(i.state);
      }
      return __collected;
    })(),
    ["skipped", "skipped"],
  );
  assert.equal((await self.state()).active ?? null, null);
  await self.navigate("Settings");
  await self.page.getByRole("button", { name: "Clear workout history" }).click();
  await self.page.getByRole("button", { name: "Clear history", exact: true }).click();
  assert.equal((await self.state()).planSession ?? null, null);
});

test("proposed_plan_and_decisions_survive_reload_and_other_questions", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Saved proposed session.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Seated Row').id,sets:3,target:8,load:30,rest:45}]}]});
        }`,
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  const proposal = required(
    (
      await (async () => {
        const __collected = [];
        for (const m of (await self.state()).conversation) {
          for (const p of m["suggestions"] ?? []) {
            __collected.push(p);
          }
        }
        return __collected;
      })()
    )[0],
  );
  await self.page.reload();
  await self.navigate("Coach");
  await expect(
    self.page.getByRole("button", { name: "Accept suggestion", exact: true }),
  ).toBeVisible();
  await self.page.getByRole("button", { name: "Review my progress", exact: true }).click();
  await expect(self.page.locator(".messages")).toContainText("No completed sets");
  await expect(
    self.page.getByRole("button", { name: "Accept suggestion", exact: true }),
  ).toBeVisible();
  await self.page.getByRole("button", { name: "Accept suggestion", exact: true }).click();
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.deepStrictEqual(
    required(
      (
        await (async () => {
          const __collected = [];
          for (const m of (await self.state()).conversation) {
            for (const p of m["suggestions"] ?? []) {
              __collected.push(p);
            }
          }
          return __collected;
        })()
      )[0],
    ).state,
    "pending",
  );
  await self.page.getByRole("button", { name: "Accept suggestion", exact: true }).click();
  await self.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  const accepted = await self.state();
  assert.deepStrictEqual(required(accepted.planSession).proposalId, proposal.id);
  assert.deepStrictEqual(
    required(
      (
        await (async () => {
          const __collected = [];
          for (const m of accepted.conversation) {
            for (const p of m["suggestions"] ?? []) {
              __collected.push(p);
            }
          }
          return __collected;
        })()
      )[0],
    ).state,
    "accepted",
  );
  await self.page.reload();
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async(message,d)=>({message:'Another possible session.',suggestions:[{type:'plan',
            items:[{exerciseId:d.exercises.find(e=>e.name==='Lat Pulldown').id,sets:3,target:8,load:30,rest:45}]}]});
        }`,
  );
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  await self.page.getByRole("button", { name: "Decline suggestion", exact: true }).click();
  const decided = await self.state();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const m of decided.conversation) {
        for (const p of m["suggestions"] ?? []) {
          __collected.push(p.state);
        }
      }
      return __collected;
    })(),
    ["accepted", "denied"],
  );
  assert.deepStrictEqual(required(decided.planSession).id, required(accepted.planSession).id);
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const m of decided.conversation) {
            for (const p of m["suggestions"] ?? []) {
              __collected.push(p.userResponse && p.decidedAt);
            }
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  await self.page.reload();
  await self.navigate("Coach");
  await expect(self.page.locator(".messages")).toContainText("Declined proposed session");
  await expect(
    self.page.getByRole("button", { name: "Accept suggestion", exact: true }),
  ).not.toBeVisible();
  await self.navigate("Settings");
  await self.page.getByRole("button", { name: "Clear coach conversation" }).click();
  await self.page.getByRole("button", { name: "Clear conversation", exact: true }).click();
  assert.deepStrictEqual((await self.state()).conversation, []);
  assert.deepStrictEqual(
    required((await self.state()).planSession).id,
    required(accepted.planSession).id,
  );
});

test("next_exercise_filters_and_saved_data_fallback", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    next: {
      message: string;
      suggestions: {
        exerciseId: unknown;
      }[];
    };
    afterDecline: unknown[];
    finished: {
      suggestions: unknown[];
    };
    calls: number;
    lat: unknown;
    rejected: unknown;
    leg: unknown;
  }>(
    self.page,
    `async()=>{
          const {LocalCoach,nextExerciseOptions}=await import('/src/services/coach.ts'),{defaults,uid,validate}=await import('/src/domain/store.ts');
          const d=defaults();d.exercises=d.exercises.filter(e=>['Chest Press','Lat Pulldown','Leg Press'].includes(e.name));
          const [chest,lat,leg]=d.exercises;
          const make=(e,when)=>({id:uid(),exerciseId:e.id,date:when,completedAt:when,sets:[],difficulty:9});
          const today=new Date().toISOString(),yesterday=new Date(Date.now()-86400000).toISOString();
          d.sessions=[make(chest,today),make(lat,yesterday)];
          d.plan=[chest,lat,leg].map(e=>({exerciseId:e.id,sets:3,target:8,load:20,rest:90}));
          const c=new LocalCoach();let calls=0;
          c.infer=async(messages,schema)=>{calls++;return {exerciseIndex:schema.properties.exerciseIndex.enum[0]}};
          const next=await c.nextExercise(d,d.sessions[0].id);
          d.sessions[0].nextExercise={status:'ready',message:next.message,exerciseId:lat.id,response:'declined'};
          const afterDecline=nextExerciseOptions(d).candidates.map(i=>d.exercises[i].id);
          d.sessions.push(make(lat,today),make(leg,today));
          const finished=await c.nextExercise(d,d.sessions[0].id);
          let rejected=false;
          d.sessions[0].nextExercise.response='maybe';
          try{validate(d)}catch{rejected=true}
          return {next,afterDecline,finished,calls,rejected,lat:lat.id,leg:leg.id};
        }`,
  );
  assert.deepStrictEqual(required(result.next.suggestions[0]).exerciseId, result.lat);
  assert.ok(contains(result.next.message, "3 sets of 8 reps at 20 kg"));
  assert.ok(contains(result.next.message, "9/10"));
  assert.deepStrictEqual(result.afterDecline, [result.leg]);
  assert.deepStrictEqual(result.finished.suggestions, []);
  assert.deepStrictEqual(result.calls, 0);
  assert.ok(truthy(result.rejected));
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await expect(self.page.locator("dialog .next-exercise")).toContainText(
    "Based on your saved workouts",
  );
  assert.deepStrictEqual(
    required(required((await self.state()).sessions[0]).nextExercise).status,
    "unavailable",
  );
  assert.ok(truthy(required(required((await self.state()).sessions[0]).nextExercise).exerciseId));
});

test("live_coach_reply_and_empty_response_retry", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const retry = await evaluateBrowser<{
    calls: number;
    answer: {
      message: string;
    };
  }>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts'),{defaults}=await import('/src/domain/store.ts');
          const c=new LocalCoach();let calls=0;
          c.engine={chat:{completions:{create:async()=>({choices:[{finish_reason:'stop',
            message:{content:JSON.stringify(++calls===1?{message:''}:{intent:'help'})}}]})}}};
          const answer=await c.ask('What can we work on?',defaults());
          return {answer,calls};
        }`,
  );
  assert.deepStrictEqual(retry.calls, 2);
  assert.ok(truthy(retry.answer.message.trim()));
  await self.mockCoach();
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async()=>({message:'Assistance makes this exercise easier.',suggestions:[]});
        }`,
  );
  await self.navigate("Overview");
  await self.start();
  await self.page.getByRole("button", { name: "Ask coach", exact: false }).click();
  await self.page.getByLabel("Message", { exact: true }).fill("Explain assistance");
  await self.page.locator("dialog").getByRole("button", { name: "Ask coach", exact: true }).click();
  await expect(self.page.locator("#live-coach-reply")).toHaveText(
    "Assistance makes this exercise easier.",
  );
  await expect(self.page.locator("dialog")).toBeVisible();
  await evaluateBrowser<unknown>(self.page, "cycle(1200)");
  await expect(self.page.locator("#rep-count")).toHaveText("1");
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');LocalCoach.prototype.ask=async()=>null;
        }`,
  );
  await self.page.getByLabel("Message", { exact: true }).fill("Review my last set");
  await self.page.locator("dialog").getByRole("button", { name: "Ask coach", exact: true }).click();
  await expect(self.page.locator("#live-coach-reply")).toContainText("Workout context changed");
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.finish();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Coach");
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.ask=async()=>{throw new Error('')};
        }`,
  );
  await self.page.getByRole("textbox", { name: "Message your coach" }).fill("Explain assistance");
  await self.page.getByRole("button", { name: "Send message" }).click();
  await expect(self.page.locator("#toast")).toContainText("Try a suggested question");
  await expect(self.page.locator("#toast")).toBeVisible();
});

test("saved_data_coaching_works_without_gpu", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Coach");
  for (const [name, text] of [
    ["Review my progress", "No completed sets"],
    ["Review my last set", "Record a completed set"],
    ["What should I do next?", "Based on your saved workouts"],
  ]) {
    await self.page.getByRole("button", { name: required(name), exact: true }).click();
    await expect(self.page.locator(".messages")).toContainText(required(text));
  }
  await expect(self.page.getByRole("button", { name: "Retry local coach" })).toHaveCount(0);
  await self.navigate("Overview");
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Ask coach", exact: false }).click();
  await self.page.getByLabel("Message", { exact: true }).fill("Review my progress");
  await self.page.locator("dialog").getByRole("button", { name: "Ask coach", exact: true }).click();
  await expect(self.page.locator("#live-coach-reply")).toContainText("No completed sets");
});

test("bounded_coach_context_keeps_valid_json", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    bytes: number;
    context: {
      active: {
        exerciseId: string;
      };
    };
    last: string;
  }>(
    self.page,
    `async()=>{
          const {boundedMessages,RULES}=await import('/src/services/coach.ts');
          const content={active:{exerciseId:'important'},goals:'é'.repeat(20000),instructions:'x'.repeat(20000),
            exercises:Array.from({length:500},(_,i)=>[i,'Exercise '+i,'Back',20,5,10,5,60,false,'long'.repeat(5000)]),
            lifetime:Array.from({length:500},(_,i)=>[i,100,500,5000])};
          const messages=boundedMessages([{role:'system',content:RULES},{role:'user',content:JSON.stringify(content)},{role:'user',content:'Plan my session'}],768);
          return {bytes:messages.reduce((n,m)=>n+new TextEncoder().encode(m.content).length,0),context:JSON.parse(messages[1].content),last:messages.at(-1).content};
        }`,
  );
  assert.ok(result.bytes <= 4096 - 1536 - 256);
  assert.deepStrictEqual(result.context.active.exerciseId, "important");
  assert.deepStrictEqual(result.last, "Plan my session");
});

test("final_json_coach_context_retains_eligible_exercises", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    context: {
      exercises: unknown[][];
      eligibleIndices: unknown[];
    };
    bytes: number;
  }>(
    self.page,
    `async()=>{
          const {boundedMessages,promptContext,RULES}=await import('/src/services/coach.ts'),{defaults}=await import('/src/domain/store.ts');
          const d=defaults();const source={...promptContext(d),eligibleIndices:[25,28]};
          source.exercises=Array.from({length:500},(_,i)=>[i,'Exercise '+i,'Back',20,5,10,5,60,false,'long'.repeat(5000)]);
          const messages=boundedMessages([{role:'system',content:RULES},{role:'user',content:JSON.stringify(source)}],60);
          return {context:JSON.parse(messages[1].content),bytes:messages.reduce((n,m)=>n+new TextEncoder().encode(m.content).length,0)};
        }`,
  );
  assert.deepStrictEqual(result.context.eligibleIndices, [25, 28]);
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const e of result.context.exercises.slice(0, 2)) {
        __collected.push(required(e[0]));
      }
      return __collected;
    })(),
    [25, 28],
  );
  assert.ok(result.bytes <= 4096 - 120 - 256);
});

test("saved_data_advice_is_immediate_while_model_load_is_pending", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');
          LocalCoach.prototype.enable=function(){this.loading=true;this.loadingPromise=new Promise(resolve=>{
            window.releaseAuditModel=()=>{this.loading=false;this.loadingPromise=null;resolve()};
          });return this.loadingPromise};
          Object.defineProperty(navigator,'gpu',{value:{},configurable:true});
        }`,
  );
  await self.navigate("Coach");
  await self.page.waitForFunction("window.releaseAuditModel !== undefined");
  await self.navigate("Overview");
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Rest", exact: true }).click();
  await expect(self.page.locator("#set-advice")).toContainText("Recorded:");
  await self.finish();
  await expect(self.page.locator("dialog .next-exercise")).toContainText(
    "Based on your saved workouts",
  );
  assert.deepStrictEqual(
    required(required(required((await self.state()).sessions[0]).sets[0]).coach).status,
    "ready",
  );
  await evaluateBrowser<unknown>(self.page, "releaseAuditModel()");
});
