import assert from "node:assert/strict";
import type { Page } from "@playwright/test";
import type { AppData } from "../../src/domain/model";
import { test, expect, required, waitForSaved } from "../fixtures/app";
import { evaluateBrowser } from "../fixtures/browser";

async function queueSession(page: Page, name: string, second = false): Promise<void> {
  await page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await page.getByLabel("Session name", { exact: true }).fill(name);
  await page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  await page.getByLabel("Load (kg) 1", { exact: true }).fill("30");
  if (second) {
    await page.locator("dialog").getByRole("button", { name: "Add exercise", exact: true }).click();
    await page.getByLabel("Exercise 2", { exact: true }).selectOption({ label: "Leg Press" });
  }
  await page.getByRole("button", { name: "Queue session", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

async function startExercise(page: Page): Promise<void> {
  await page.getByText("Advanced settings", { exact: true }).click();
  await page.getByLabel("Rep input mode").selectOption("manual");
  await page.getByRole("button", { name: "Start workout", exact: true }).click();
  await expect(page.locator("#live-status")).toContainText("Manual");
}

test("dated session queue preserves order, edits, and skipped states", async ({ app }) => {
  await queueSession(app.page, "Upper body");
  await queueSession(app.page, "Leg day");
  const upper = app.page
    .locator(".gym-session")
    .filter({ has: app.page.getByRole("heading", { name: "Upper body", exact: true }) });
  await upper.getByRole("button", { name: "Edit session", exact: true }).click();
  await app.page.getByLabel("Planned date").fill("2027-01-12");
  await app.page.getByLabel("Target reps 1", { exact: true }).fill("12");
  await app.page.getByRole("button", { name: "Save session", exact: true }).click();
  await upper.getByRole("button", { name: "Move Upper body later", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions[0].name === 'Leg day'");
  await app.page.reload();
  const data = await app.state();
  assert.deepEqual(
    data.gymSessions.map((session) => session.name),
    ["Leg day", "Upper body"],
  );
  assert.equal(data.gymSessions[1]?.plannedDate, "2027-01-12");
  assert.equal(data.gymSessions[1]?.exercises[0]?.target, 12);
  assert.equal(data.active, null);
  await app.page
    .locator(".gym-session")
    .first()
    .getByRole("button", { name: "Skip session", exact: true })
    .click();
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Skip session", exact: true })
    .click();
  assert.equal((await app.state()).gymSessions[0]?.state, "skipped");
  await expect(app.page.locator(".gym-session").first()).toContainText("skipped");
});

test("templates support substitution, ordering, skipping, duplication, and independent queued copies", async ({
  app,
}) => {
  await app.page.getByRole("button", { name: "New template", exact: true }).click();
  await app.page.getByLabel("Template name").fill("Full body");
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  await app.page.getByLabel("Load (kg) 1", { exact: true }).fill("42");
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Add exercise", exact: true })
    .click();
  await expect(app.page.getByLabel("Load (kg) 1", { exact: true })).toHaveValue("42");
  await app.page.getByLabel("Exercise 2", { exact: true }).selectOption({ label: "Leg Press" });
  await app.page
    .locator("[data-editor-exercise]")
    .nth(1)
    .getByRole("button", { name: "Move exercise earlier", exact: true })
    .click();
  await expect(app.page.getByLabel("Exercise 1", { exact: true })).toHaveValue(
    required((await app.state()).exercises.find((exercise) => exercise.name === "Leg Press")).id,
  );
  await app.page
    .locator("[data-editor-exercise]")
    .nth(1)
    .getByRole("button", { name: "Skip exercise", exact: true })
    .click();
  await app.page.getByRole("button", { name: "Save template", exact: true }).click();
  const template = app.page.locator("[data-template]").first();
  await template.getByRole("button", { name: "Queue session", exact: true }).click();
  await app.page.getByLabel("Session name").fill("Monday");
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Queue session", exact: true })
    .click();
  const queued = required((await app.state()).gymSessions[0]);
  assert.equal(queued.exercises.length, 1);
  await template.getByRole("button", { name: "Edit template", exact: true }).click();
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Chest Press" });
  await app.page.getByRole("button", { name: "Save template", exact: true }).click();
  assert.deepEqual((await app.state()).gymSessions[0], queued);
  await template.getByRole("button", { name: "Duplicate template", exact: true }).click();
  await app.page.getByLabel("Template name").fill("Full body alternate");
  await app.page.getByRole("button", { name: "Save template", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).templates.length === 2");
  await app.page.reload();
  assert.equal((await app.state()).templates.length, 2);
  assert.equal((await app.state()).gymSessions.length, 1);
});

test("two exercises belong to one gym visit with one summary and weekly count", async ({ app }) => {
  await queueSession(app.page, "Gym visit", true);
  await app.page.getByRole("button", { name: "Start session", exact: true }).click();
  assert.equal((await app.state()).active, null);
  await app.page.getByRole("button", { name: "Set up exercise", exact: true }).first().click();
  await startExercise(app.page);
  await app.manualRep();
  await app.finish();
  await app.navigate("Sessions");
  await app.page.getByRole("button", { name: "Edit remaining exercises", exact: true }).click();
  await app.page.getByLabel("Exercise 2", { exact: true }).selectOption({ label: "Chest Press" });
  await app.page.getByLabel("Target reps 2", { exact: true }).fill("9");
  await app.page.getByRole("button", { name: "Save session", exact: true }).click();
  await expect(app.page.locator(".next-exercise")).toContainText("Chest Press");
  await app.page.getByRole("button", { name: "Set up exercise", exact: true }).first().click();
  await startExercise(app.page);
  await app.manualRep();
  await app.finish();
  await app.navigate("Sessions");
  const before = await app.state();
  assert.equal(before.sessions.length, 2);
  assert.equal(new Set(before.sessions.map((workout) => workout.gymSessionId)).size, 1);
  assert.equal(before.gymSessions[0]?.state, "active");
  await expect(app.page.locator(".stats article").first()).toContainText("0 sessions");
  await app.page.getByRole("button", { name: "Finish session", exact: true }).click();
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Finish session", exact: true })
    .click();
  await expect(app.page.locator(".gym-session")).toHaveCount(1);
  await expect(app.page.locator(".gym-session")).toContainText("2 exercises · 2 sets · 2 reps");
  await app.navigate("Sessions");
  await expect(app.page.locator(".stats article").first()).toContainText("1 sessions");
  await app.page.reload();
  assert.equal((await app.state()).gymSessions[0]?.state, "completed");
  await app.navigate("Progress");
  await expect(
    app.page.getByRole("heading", { name: "Exercise progress", exact: true }),
  ).toBeVisible();
  await expect(app.page.locator("[data-progress-exercise]")).toHaveCount(2);
});

test("future session edits and accepted coach plans do not alter an active exercise", async ({
  app,
}) => {
  await app.mockCoach();
  await queueSession(app.page, "Current visit");
  await queueSession(app.page, "Future visit");
  await app.page.getByRole("button", { name: "Start session", exact: true }).first().click();
  await app.page.getByRole("button", { name: "Set up exercise", exact: true }).click();
  await startExercise(app.page);
  await app.manualRep();
  const before = await app.state();
  await app.page.getByRole("link", { name: "Your sessions", exact: true }).click();
  await app.page.getByRole("button", { name: "Edit session", exact: true }).click();
  await app.page.getByLabel("Target reps 1", { exact: true }).fill("12");
  await app.page.getByRole("button", { name: "Save session", exact: true }).click();
  await evaluateBrowser(
    app.page,
    `async()=>{
    const {LocalCoach}=await import('/src/services/coach.ts');
    LocalCoach.prototype.ask=async(message,data)=>({message:'Next visit.',suggestions:[{type:'plan',items:[{exerciseId:data.exercises[0].id,sets:3,target:8,load:30,rest:45}]}]});
  }`,
  );
  await app.navigate("Coach");
  await app.page.getByRole("button", { name: "Plan my session", exact: true }).click();
  await app.page.getByRole("button", { name: "Accept suggestion", exact: true }).click();
  await app.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  const after = await app.state();
  assert.equal(after.gymSessions.length, 3);
  assert.equal(after.planSession?.id, before.planSession?.id);
  assert.equal(after.active?.sessionId, before.active?.sessionId);
  assert.equal(after.active?.load, before.active?.load);
  assert.deepEqual(after.sessions[0]?.sets[0]?.reps, before.sessions[0]?.sets[0]?.reps);
  assert.equal(after.gymSessions[1]?.exercises[0]?.target, 12);
});

test("only one gym session can be active and remaining exercises can be skipped", async ({
  app,
}) => {
  await queueSession(app.page, "First visit", true);
  await queueSession(app.page, "Second visit");
  await app.page.getByRole("button", { name: "Start session", exact: true }).first().click();
  const activeId = required(
    (await app.state()).gymSessions.find((gym) => gym.state === "active"),
  ).id;
  await app.page.getByRole("button", { name: "Start session", exact: true }).click();
  await expect(app.page.locator("#toast")).toContainText("Finish your current session");
  assert.equal(
    required((await app.state()).gymSessions.find((gym) => gym.state === "active")).id,
    activeId,
  );
  await app.page.getByRole("button", { name: "Skip exercise", exact: true }).first().click();
  assert.equal((await app.state()).gymSessions[0]?.exercises[0]?.state, "skipped");
  await app.page.getByRole("button", { name: "Finish session", exact: true }).click();
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Finish session", exact: true })
    .click();
  const finished = required((await app.state()).gymSessions[0]);
  assert.ok(finished.exercises.every((exercise) => exercise.state === "skipped"));
  await app.navigate("Sessions");
  await expect(app.page.locator(".stats article").first()).toContainText("0 sessions");
});

test("legacy plans retain gym grouping while unlinked workouts remain separate", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    groups: number;
    linked: string[];
    independent: string[];
    first: AppData;
    again: AppData;
  }>(
    app.page,
    `async () => {
    const {defaults,validate,migrate,makeSet,uid}=await import('/src/domain/store.ts');
    const data=defaults(), e=data.exercises[0], date='2026-12-01T10:00:00.000Z';
    const make=(id,planId,planItemId)=>{
      const set=makeSet(e);set.finished=true;set.duration=1000;
      set.reps=[{id:uid(),at:1000,duration:1000,source:'manual',positions:[]}];
      return {id,exerciseId:e.id,date,completedAt:date,sets:[set],...(planId?{planId,planItemId}:{})};
    };
    delete data.gymSessions;delete data.templates;
    data.plan=[{...e,exerciseId:e.id,id:'block-one',state:'completed'},{...e,exerciseId:e.id,id:'block-two',state:'completed'}];
    data.planSession={id:'old-plan',completedAt:date};
    data.sessions=[make('linked-one','old-plan','block-one'),make('linked-two','old-plan','block-two'),make('single-one'),make('single-two')];
    const migrated=migrate(validate(data)), again=migrate(validate(migrated));
    return {groups:migrated.gymSessions.length,linked:migrated.sessions.slice(0,2).map(s=>s.gymSessionId),independent:migrated.sessions.slice(2).map(s=>s.gymSessionId),first:migrated,again};
  }`,
  );
  assert.equal(result.groups, 3);
  assert.deepEqual(result.linked, ["old-plan", "old-plan"]);
  assert.equal(new Set(result.independent).size, 2);
  assert.deepEqual(result.first, result.again);
});

test("session and template backup merges remap conflicts and remain idempotent", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    sessions: number;
    templates: number;
    workouts: number;
    associated: boolean;
    proposalLinked: boolean;
    mirrorComplete: boolean;
    stable: boolean;
  }>(
    app.page,
    `async () => {
    const {defaults,validate,merge,makeSet,uid}=await import('/src/domain/store.ts');
    const {createGymSession,sessionExercises}=await import('/src/domain/sessions.ts');
    const current=defaults(),incoming=defaults(),e=incoming.exercises[0];
    const gym=createGymSession('Imported visit',[{...e,exerciseId:e.id}]);
    gym.id='collision';gym.state='active';gym.startedAt=gym.createdAt;gym.completedAt=null;
    gym.proposalId='proposal';
    gym.exercises[0].state='completed';incoming.gymSessions=[gym];
    incoming.plan=gym.exercises;incoming.planSession={id:gym.id,proposalId:gym.proposalId,completedAt:null};
    current.gymSessions=[{...createGymSession('Local visit',[{...current.exercises[0],exerciseId:current.exercises[0].id}]),id:'collision'}];
    const proposal={id:'proposal',state:'accepted',type:'plan',items:[{exerciseId:e.id,sets:3,target:8,load:30,rest:45}]};
    current.conversation=[{role:'assistant',date:gym.createdAt,content:'Local plan.',suggestions:[proposal]}];
    incoming.conversation=[{role:'assistant',date:gym.createdAt,content:'Imported plan.',suggestions:[proposal]}];
    const set=makeSet(e);set.finished=true;set.duration=1000;set.reps=[{id:uid(),at:1000,duration:1000,source:'manual',positions:[]}];
    incoming.sessions=[{id:uid(),exerciseId:e.id,date:gym.createdAt,completedAt:gym.createdAt,gymSessionId:gym.id,gymExerciseId:gym.exercises[0].id,sets:[set]}];
    incoming.templates=[{id:'template',name:'Imported template',exercises:sessionExercises([{...e,exerciseId:e.id}])}];
    const merged=merge(current,validate(incoming)),again=merge(merged,incoming),record=merged.sessions[0];
    return {sessions:merged.gymSessions.length,templates:merged.templates.length,workouts:merged.sessions.length,associated:record.gymSessionId!=='collision'&&merged.gymSessions.some(g=>g.id===record.gymSessionId&&g.exercises.some(i=>i.id===record.gymExerciseId)),proposalLinked:merged.gymSessions.find(g=>g.id===record.gymSessionId).proposalId===merged.conversation.find(m=>m.content==='Imported plan.').suggestions[0].id,mirrorComplete:merged.planSession.completedAt===gym.createdAt,stable:JSON.stringify(merged)===JSON.stringify(again)};
  }`,
  );
  assert.deepEqual(result, {
    sessions: 2,
    templates: 1,
    workouts: 1,
    associated: true,
    proposalLinked: true,
    mirrorComplete: true,
    stable: true,
  });
});

test("legacy partial workouts and empty exercise blocks migrate without false completions", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    partial: string;
    empty: string;
    active: string;
    preserved: number;
  }>(
    app.page,
    `async()=>{
        const {defaults,makeSet,validate,migrate,uid}=await import('/src/domain/store.ts');
        const data=defaults(),e=data.exercises[0],date='2026-12-01T10:00:00.000Z';
        const set=makeSet(e);set.duration=1000;set.reps=[{id:uid(),at:1000,duration:1000,source:'manual',positions:[]}];
        data.sessions=[{id:'partial',exerciseId:e.id,date,completedAt:null,sets:[set]}];
        data.plan=[{...e,exerciseId:e.id,id:'empty-block',state:'completed'}];data.planSession={id:'empty-plan',completedAt:date};
        const migrated=migrate(validate(data));validate(migrated);
        return {partial:migrated.gymSessions.find(g=>g.id==='partial').state,empty:migrated.gymSessions.find(g=>g.id==='empty-plan').exercises[0].state,active:String(migrated.active),preserved:migrated.sessions[0].sets[0].reps.length};
      }`,
  );
  assert.deepEqual(result, {
    partial: "pending",
    empty: "skipped",
    active: "null",
    preserved: 1,
  });
});

test("progress compares only matching loads, targets, and per-rep machine positions", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    comparable: boolean;
    change: number;
    effort: number;
    mismatch: boolean;
    mixed: boolean;
  }>(
    app.page,
    `async () => {
    const {defaults,makeSet,uid}=await import('/src/domain/store.ts');
    const {exerciseProgress}=await import('/src/domain/progress.ts');
    const data=defaults(),e=data.exercises[0];
    const make=(date,count,seat)=>{
      const set=makeSet({...e,load:30,target:10});set.finished=true;set.duration=count*1000;set.effort=count===10?7:8;
      set.reps=Array.from({length:count},(_,i)=>({id:uid(),at:(i+1)*1000,duration:1000,source:'manual',positions:[{id:'seat',label:'Seat',value:seat}]}));
      return {id:uid(),exerciseId:e.id,date,completedAt:date,difficulty:6,sets:[set]};
    };
    data.sessions=[make('2026-12-01T10:00:00.000Z',8,'2'),make('2026-12-02T10:00:00.000Z',10,'2')];
    const matching=exerciseProgress(data,e.id);
    data.sessions[1].sets[0].load=35;const mismatch=exerciseProgress(data,e.id).comparable;
    data.sessions[1].sets[0].load=30;data.sessions[1].sets[0].reps[0].positions[0].value='3';
    return {comparable:matching.comparable,change:matching.repChange,effort:matching.latest.set.effort,mismatch,mixed:exerciseProgress(data,e.id).comparable};
  }`,
  );
  assert.deepEqual(result, {
    comparable: true,
    change: 2,
    effort: 7,
    mismatch: false,
    mixed: false,
  });
});
