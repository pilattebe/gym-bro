import assert from "node:assert/strict";
import { expect, required, test, waitForSaved } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("coach proposes separate sessions and adds the named one without losing the other", async ({
  app,
}) => {
  await app.page.clock.setFixedTime(new Date("2026-12-20T12:00:00.000Z"));
  await app.navigate("Coach");
  const send = async (message: string) => {
    await app.page.getByRole("textbox", { name: "Message your coach" }).fill(message);
    await app.page.getByRole("button", { name: "Send message" }).click();
  };
  await send("i want to do arms on monday and legs on friday");
  await expect(app.page.locator(".message.assistant").last()).toContainText("2 separate sessions");
  const arms = app.page.getByRole("region", { name: "Arms session", exact: true });
  const legs = app.page.getByRole("region", { name: "Legs session", exact: true });
  await expect(arms).toContainText("2026-12-21");
  await expect(legs).toContainText("2026-12-25");
  await expect(arms.locator("li").first().locator("strong")).toHaveText("Biceps Curl");
  await expect(legs).toContainText("Leg Press");
  await expect(legs).toContainText("Leg Curl");
  let data = await app.state();
  const proposals = required(data.conversation.at(-1)?.suggestions);
  assert.equal(proposals.length, 2);
  assert.equal(data.gymSessions.length, 0);
  assert.equal(data.active, null);
  await send("Add the monday one first");
  await expect(app.page.locator("dialog")).toContainText("Arms session on 2026-12-21");
  assert.equal((await app.state()).gymSessions.length, 0);
  await app.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 1");
  await expect(app.page.getByRole("textbox", { name: "Message your coach" })).toBeVisible();
  await expect(legs).toBeVisible();
  data = await app.state();
  assert.equal(data.gymSessions[0]?.name, "Arms session");
  assert.equal(data.gymSessions[0]?.plannedDate, "2026-12-21");
  assert.equal(data.gymSessions[0]?.proposalId, proposals[0]?.id);
  await send("Add the Friday one");
  await expect(app.page.locator("dialog")).toContainText("Legs session on 2026-12-25");
  await app.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 2");
  await app.page.reload();
  data = await app.state();
  assert.deepEqual(
    data.gymSessions.map((session) => session.plannedDate),
    ["2026-12-21", "2026-12-25"],
  );
  assert.equal(data.active, null);
  await app.navigate("Coach");
  await send("Add the Monday one");
  await expect(app.page.locator(".message.assistant").last()).toContainText("already been added");
  await expect(app.page.locator("dialog[open]")).toHaveCount(0);
  assert.equal((await app.state()).gymSessions.length, 2);
  await send("Show upcoming sessions");
  await expect(app.page.locator(".message.assistant").last()).toContainText(
    "Arms session on 2026-12-21",
  );
  await expect(app.page.locator(".message.assistant").last()).toContainText(
    "Legs session on 2026-12-25",
  );
});

test("local tools recover a declined legacy mixed plan and retain multi-day context", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    name: string;
    date: string;
    groups: string[];
    selection: string;
    oldState: string;
    correctionDate: string;
    ordinal: string;
    ambiguity: string;
    combined: number;
  }>(
    app.page,
    `async()=>{
    const {defaults}=await import('/src/domain/store.ts');
    const {LocalCoach}=await import('/src/services/coach.ts');
    const {coachToolCall}=await import('/src/domain/coach-tools.ts');
    const data=defaults(),date='2026-12-20T12:00:00.000Z';
    const e=data.exercises[0];
    data.conversation=[
      {role:'user',content:'i want to do arms on monday and legs on friday',date},
      {role:'assistant',content:'Old mixed plan.',date,suggestions:[{type:'plan',id:'old',state:'denied',name:'Legs & Arms session',plannedDate:'2026-12-21',items:[{exerciseId:e.id,sets:e.sets,target:e.target,load:e.load,rest:e.rest}]}]},
      {role:'user',content:'Declined proposed session plan.',date},
    ];
    const coach=new LocalCoach();
    const answer=await coach.ask('Add the Monday one first',data);
    const plan=answer.suggestions[0];
    const oldState=data.conversation[1].suggestions[0].state;
    const correction=coachToolCall('I said legs',data,false,new Date(date));
    const combined=coachToolCall('Plan arms and legs on Monday',data,false,new Date(date));
    const separate=coachToolCall('Plan arms on Monday and legs on Friday',data,false,new Date(date));
    const arms={type:'plan',id:'arms',state:'pending',name:'Arms session',plannedDate:'2026-12-21',items:plan.items};
    const legs={...arms,id:'legs',name:'Legs session',plannedDate:'2026-12-25'};
    data.conversation=[{role:'assistant',content:'Two plans.',date,suggestions:[arms,legs]}];
    const ordinal=coachToolCall('Add the second one',data,false,new Date(date));
    data.conversation[0].suggestions=[arms,{...arms,id:'other-arms',plannedDate:'2026-12-28'}];
    const ambiguity=coachToolCall('Add the Monday one',data,false,new Date(date));
    return {name:plan.name,date:plan.plannedDate,groups:plan.items.map(item=>data.exercises.find(exercise=>exercise.id===item.exerciseId).group),selection:answer.selection.type,oldState,correctionDate:correction.sessions[0].request.plannedDate,ordinal:ordinal.proposalId,ambiguity:ambiguity.tool,combined:combined.sessions.length};
  }`,
  );
  assert.equal(result.name, "Arms session");
  assert.equal(result.date, "2026-12-21");
  assert.ok(result.groups.every((group) => group === "Arms & Bodyweight Assist"));
  assert.equal(result.selection, "suggested");
  assert.equal(result.oldState, "denied");
  assert.equal(result.correctionDate, "2026-12-25");
  assert.equal(result.ordinal, "legs");
  assert.equal(result.ambiguity, "clarify");
  assert.equal(result.combined, 1);
});

test("model-selected accessory exercises cannot omit the main leg movements", async ({ app }) => {
  const result = await evaluateBrowser<{ names: string[]; unchanged: boolean; dates: string[] }>(
    app.page,
    `async()=>{
      const {defaults}=await import('/src/domain/store.ts');
      const {LocalCoach}=await import('/src/services/coach.ts');
      const data=defaults(),before=JSON.stringify(data),coach=new LocalCoach();
      coach.engine={};
      coach.infer=async(messages,schema)=>({items:[{exerciseIndex:data.exercises.findIndex(exercise=>exercise.name==='Leg Extension')},{exerciseIndex:data.exercises.findIndex(exercise=>exercise.name==='Rotary Hip')}]});
      const result=await coach.ask('Plan arms for 2026-12-21 and legs for 2026-12-25',data);
      return {names:result.suggestions[1].items.map(item=>data.exercises.find(exercise=>exercise.id===item.exerciseId).name),unchanged:JSON.stringify(data)===before,dates:result.suggestions.map(plan=>plan.plannedDate)};
    }`,
  );
  assert.ok(result.names.includes("Leg Press"));
  assert.ok(result.names.some((name) => /Leg Curl/.test(name)));
  assert.ok(result.names.includes("Hip Thrust"));
  assert.equal(result.unchanged, true);
  assert.deepEqual(result.dates, ["2026-12-21", "2026-12-25"]);
});
