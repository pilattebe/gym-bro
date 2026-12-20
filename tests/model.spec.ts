import assert from "node:assert/strict";
import { evaluateBrowser } from "./fixtures/browser.js";
import {
  contains,
  expect,
  field,
  required,
  round,
  test,
  truthy,
  waitForSaved,
} from "./fixtures/model.js";

test("consistent_completed_targets @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await self.advice("success");
  const advice = field(result, "output");
  assert.ok(contains(["hold", "increase"], field(advice, "action")));
  assert.ok(
    contains(
      [field(result, "load"), round(field(result, "load") + field(result, "increment"), 2)],
      field(required(required(field(advice, "suggestions"))[0]), "value"),
    ),
  );
  assert.deepStrictEqual(
    field(required(required(field(advice, "suggestions"))[0]), "exerciseId"),
    field(result, "exerciseId"),
  );
  assert.ok(contains(field(advice, "message"), "12/10"));
});

test("missed_target_never_increases @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await self.advice("missed");
  assert.ok(contains(["hold", "decrease"], field(field(result, "output"), "action")));
  assert.ok(
    field(required(required(field(field(result, "output"), "suggestions"))[0]), "value") <=
      field(result, "load"),
  );
  assert.ok(contains(field(field(result, "output"), "message"), "5/10"));
});

test("declined_increase_is_remembered @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await self.advice("declined");
  assert.deepStrictEqual(field(field(result, "output"), "action"), "hold");
  assert.deepStrictEqual(
    field(required(required(field(field(result, "output"), "suggestions"))[0]), "value"),
    field(result, "load"),
  );
});

test("complete_plan_uses_library_and_adapts_sets @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    library: { id: string; group: unknown; load: unknown; target: unknown }[];
    output: { suggestions: { items: { exerciseId: string; load: unknown; target: unknown }[] }[] };
    recommended: number;
    summary: { exercises: unknown[] };
    id: unknown;
  }>(
    self.page,
    `async ()=>{
          const f=await fakeHistory('plan'),{promptContext,suggestedSets}=await import('/src/services/coach.ts');
          const output=await realCoach.ask('Prepare my next full-body session. Include Chest Press with 6 sets because I regularly finish 6 or 7 instead of 5. Include back and legs. Use my saved loads, targets and rest.',f.data,'plan');
          return {output,library:f.data.exercises,summary:promptContext(f.data),recommended:suggestedSets(f.data,f.e.id),id:f.e.id};
        }`,
  );
  console.log("Real plan:", field(result, "output"));
  assert.deepStrictEqual(
    required(field(field(result, "summary"), "exercises")).length,
    required(field(result, "library")).length,
  );
  assert.deepStrictEqual(field(result, "recommended"), 6);
  const plan = field(required(required(field(field(result, "output"), "suggestions"))[0]), "items");
  assert.ok(truthy(plan));
  const known = Array.from(
    new Set(
      await (async () => {
        const __collected = [];
        for (const e of field(result, "library")) {
          __collected.push(field(e, "id"));
        }
        return __collected;
      })(),
    ),
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const i of plan) {
            __collected.push(contains(known, field(i, "exerciseId")));
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  const profiles = Object.fromEntries(
    await (async () => {
      const __collected = [];
      for (const e of field(result, "library")) {
        __collected.push([field(e, "id"), e] as const);
      }
      return __collected;
    })(),
  );
  const groups = Array.from(
    new Set(
      await (async () => {
        const __collected = [];
        for (const i of plan) {
          __collected.push(field(required(profiles)[field(i, "exerciseId")], "group"));
        }
        return __collected;
      })(),
    ),
  );
  assert.ok(
    truthy(
      ["Chest & Shoulders", "Back", "Legs & Glutes"].every((value) => contains(groups, value)),
    ),
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const i of plan) {
            __collected.push(
              field(i, "load") === field(required(profiles)[field(i, "exerciseId")], "load") &&
                field(i, "target") === field(required(profiles)[field(i, "exerciseId")], "target"),
            );
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  const chest = required(
    (
      await (async () => {
        const __collected = [];
        for (const i of plan) {
          if (field(i, "exerciseId") === field(result, "id")) {
            __collected.push(i);
          }
        }
        return __collected;
      })()
    )[0],
  );
  assert.ok(contains([6, 7], field(chest, "sets")));
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const [method, url] of self.requests) {
            if (!url.startsWith(baseURL)) {
              __collected.push(contains(["GET", "HEAD"], method));
            }
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
});

test("assistance_progression_means_less_assistance @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    output: { message: string; action: unknown; suggestions: { value: unknown }[] };
    load: number;
    increment: number;
  }>(
    self.page,
    `async()=>{
          const f=await fakeHistory('success'),assist=f.data.exercises.find(e=>e.name==='Assisted Dip');
          for(const s of f.data.sessions){s.exerciseId=assist.id;for(const set of s.sets)set.load=assist.load;}
          const output=await realCoach.afterSet(f.data,f.session.id,f.set.id);
          return {output,load:assist.load,increment:assist.increment};
        }`,
  );
  console.log("Assistance:", result);
  assert.ok(contains(["hold", "increase"], field(field(result, "output"), "action")));
  assert.ok(
    contains(
      [field(result, "load"), round(field(result, "load") - field(result, "increment"), 2)],
      field(required(required(field(field(result, "output"), "suggestions"))[0]), "value"),
    ),
  );
  assert.ok(contains(field(field(result, "output"), "message"), "assistance"));
});

test("z_float32_fallback_real_inference @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    model: string;
    output: { action: unknown };
  }>(
    self.page,
    `async()=>{
          await realCoach.engine.unload();realCoach.worker.terminate();
          const {LocalCoach}=await import('/src/services/coach.ts');
          Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({features:new Set()})},configurable:true});
          realCoach=new LocalCoach();await realCoach.enable();
          Object.defineProperty(navigator,'gpu',{value:realGPU,configurable:true});
          const f=await fakeHistory('missed');
          return {model:realCoach.model,output:await realCoach.afterSet(f.data,f.session.id,f.set.id)};
        }`,
  );
  console.log("Float32 hardware inference:", result);
  assert.ok(contains(field(result, "model"), "q4f32"));
  assert.ok(contains(["hold", "decrease"], field(field(result, "output"), "action")));
});

test("window_gpu_when_worker_gpu_is_unavailable @hardware", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<
    { backend: string; diagnostics: string; ticks: number; output: { action: unknown } }[]
  >(
    self.page,
    `async()=>{
          await realCoach.engine.unload();realCoach.worker?.terminate();
          const {LocalCoach}=await import('/src/services/coach.ts'),NativeWorker=window.Worker;
          const results=[];
          try {
            for(const mode of ['unsupported','reload-error','fatal-error']){
              const script=\`self.onmessage=e=>{
                if(e.data.kind==='gym-bro-capabilities')self.postMessage({kind:'gym-bro-capabilities',supported:\${mode!=='unsupported'},features:['shader-f16']});
                else if(e.data.kind==='reload'){\${mode==='fatal-error'?"throw new Error('Worker initialization crashed')":"self.postMessage({kind:'throw',uuid:e.data.uuid,content:'Worker initialization failed'})"}}
              }\`;
              const url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
              window.Worker=function(path,options){return new NativeWorker(String(path).includes('model-worker.ts')?url:path,options);};
              realCoach=new LocalCoach();
              try{
                await realCoach.enable();
                const f=await fakeHistory('missed');let ticks=0;const timer=setInterval(()=>ticks++,10);
                try {results.push({mode,backend:realCoach.backend,diagnostics:realCoach.diagnostics,output:await realCoach.afterSet(f.data,f.session.id,f.set.id),ticks});}
                finally{clearInterval(timer);}
              }finally{URL.revokeObjectURL(url);if(realCoach.engine)await realCoach.engine.unload();}
            }
            return results;
          } finally {
            window.Worker=NativeWorker;
            realCoach=new LocalCoach();await realCoach.enable();
          }
        }`,
  );
  console.log("Foreground compatibility:", result);
  for (const scenario of result) {
    assert.deepStrictEqual(field(scenario, "backend"), "main");
    assert.ok(contains(field(scenario, "diagnostics"), "Worker:"));
    assert.ok(contains(["hold", "decrease"], field(field(scenario, "output"), "action")));
    assert.ok(field(scenario, "ticks") > 0);
  }
});

test("next_exercise_respects_completed_work_and_accepted_plan @hardware", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    next: { message: string; suggestions: { exerciseId: unknown }[] };
    expected: unknown;
  }>(
    self.page,
    `async()=>{
          const f=await fakeHistory('success');
          f.session.completedAt=new Date().toISOString();
          const lat=f.data.exercises.find(e=>e.name==='Lat Pulldown');
          f.data.plan=[f.e,lat].map(e=>({exerciseId:e.id,sets:4,target:8,load:e.load,rest:90}));
          const next=await realCoach.nextExercise(f.data,f.session.id);
          return {next,expected:lat.id};
        }`,
  );
  console.log("Real next exercise:", result);
  assert.deepStrictEqual(
    field(required(required(field(field(result, "next"), "suggestions"))[0]), "exerciseId"),
    field(result, "expected"),
  );
  assert.ok(contains(field(field(result, "next"), "message"), "4 sets × 8 reps"));
  assert.ok(contains(field(field(result, "next"), "message"), "accepted plan"));
});

test("practical_questions_return_nonempty_grounded_answers @hardware", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<
    Record<string, { message: string }> & {
      progress: { message: string };
      explanation: { message: string };
      classified: { message: string };
      nextSet: { suggestions: { type: string }[] };
      load: { suggestions: unknown };
    }
  >(
    self.page,
    `async()=>{
          const f=await fakeHistory('success');
          const progress=await realCoach.ask('Review my progress',f.data);
          const load=await realCoach.ask('Review my last set',f.data);
          const explanation=await realCoach.ask('Explain assisted exercises in one sentence.',f.data);
          const classified=await realCoach.ask('Summarize my recorded results.',f.data);
          const nextSet=await realCoach.ask('What weight should I use for my next set?',f.data);
          return {progress,load,explanation,classified,nextSet};
        }`,
  );
  console.log("Real practical answers:", result);
  assert.ok(contains(field(field(result, "progress"), "message"), "9 sets"));
  assert.ok(contains(field(field(result, "progress"), "message"), "108 reps"));
  assert.ok(truthy(field(field(result, "load"), "suggestions")));
  assert.ok(
    contains(required(field(field(result, "explanation"), "message")).toLowerCase(), "assist"),
  );
  assert.ok(
    contains(
      field(field(result, "explanation"), "message"),
      "More assistance makes the exercise easier",
    ),
  );
  assert.ok(contains(field(field(result, "classified"), "message"), "108 reps"));
  assert.deepStrictEqual(
    field(required(required(field(field(result, "nextSet"), "suggestions"))[0]), "type"),
    "load",
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const answer of Object.values(result)) {
            __collected.push(required(field(answer, "message")).trim());
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
});

test("zz_application_automatically_loads_and_reuses_offline @hardware", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    "async()=>{await realCoach.engine.unload();realCoach.worker.terminate();realCoach.engine=null;}",
  );
  await self.page.close();
  const page = await self.context.newPage();
  try {
    await page.goto(baseURL + "#auto-coach");
    await page
      .locator(".mobile-nav")
      .getByRole("button", { name: required("Coach"), exact: true })
      .click();
    await expect(page.locator(".coach-chat .badge")).toHaveText(required("ON-DEVICE"), {
      timeout: 180000,
    });
    await page
      .locator(".mobile-nav")
      .getByRole("button", { name: required("Overview"), exact: true })
      .click();
    await page.getByRole("button", { name: required("Start a workout"), exact: true }).click();
    await page
      .locator("dialog")
      .getByRole("button", { name: required("Start Chest Press"), exact: true })
      .click();
    await page.getByText("Advanced settings", { exact: true }).click();
    await page.getByLabel("Rep input mode").selectOption("manual");
    await page.getByLabel("Target reps", { exact: true }).fill("1");
    await page.getByRole("button", { name: required("Start workout"), exact: true }).click();
    await page.getByRole("button", { name: required("UP"), exact: true }).click();
    await page.getByRole("button", { name: required("DOWN"), exact: true }).click();
    await page.getByRole("button", { name: required("Finish set"), exact: false }).click();
    await waitForSaved(
      page,
      "async()=> (await savedState()).sessions[0]?.sets[0]?.coach?.status === 'ready'",
      { timeout: 120000 },
    );
    await expect(page.locator("#set-advice")).toContainText(required("Hold load"));
    await page.getByRole("button", { name: required("Finish workout"), exact: true }).click();
    await page.getByLabel("How difficult was it?").selectOption("5");
    await page
      .locator("dialog")
      .getByRole("button", { name: required("Finish workout"), exact: true })
      .click();
    await waitForSaved(
      page,
      "async()=> (await savedState()).sessions[0]?.nextExercise?.status === 'ready'",
      { timeout: 120000 },
    );
    await expect(page.locator("dialog .next-exercise")).toContainText(required("Next:"));
    await page.getByRole("button", { name: required("Close dialog") }).click();
    await page.waitForFunction(
      "document.querySelector('#save-status')?.textContent === 'Saved on device'",
    );
    assert.ok(
      truthy(
        await evaluateBrowser<unknown>(
          page,
          "async()=>!!navigator.serviceWorker.controller && !!(await caches.match('./'))",
        ),
      ),
    );
    await self.context.setOffline(true);
    await page.reload();
    await page
      .locator(".mobile-nav")
      .getByRole("button", { name: required("Coach"), exact: true })
      .click();
    await expect(page.locator(".coach-chat .badge")).toHaveText(required("ON-DEVICE"), {
      timeout: 180000,
    });
  } finally {
    await self.context.setOffline(false);
    await page.close();
  }
});
