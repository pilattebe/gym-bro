import assert from "node:assert/strict";
import { expect, required, test, waitForSaved } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("coach respects muscle groups, Friday requests, and corrections without a model", async ({
  app,
}) => {
  await app.page.clock.setFixedTime(new Date("2026-12-20T12:00:00.000Z"));
  await app.navigate("Coach");
  const send = async (message: string, answer: string) => {
    await app.page.getByRole("textbox", { name: "Message your coach" }).fill(message);
    await app.page.getByRole("button", { name: "Send message" }).click();
    await expect(app.page.locator(".message.assistant").last()).toContainText(answer);
  };
  await send("Plan a session for back training for today", "Back session for 2026-12-20");
  let data = await app.state();
  const back = required(required(data.conversation.at(-1)).suggestions?.[0]);
  assert.ok(back.type === "plan");
  assert.equal(back.plannedDate, "2026-12-20");
  assert.ok(
    back.items.every(
      (item) =>
        required(data.exercises.find((exercise) => exercise.id === item.exerciseId)).group ===
        "Back",
    ),
  );
  assert.equal(data.gymSessions.length, 0);
  await expect(app.page.locator(".message.assistant").last()).toContainText("SAVED WORKOUT DATA");
  await app.page.getByRole("button", { name: "Accept suggestion", exact: true }).click();
  await app.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await app.navigate("Coach");
  await send("next friday, i want to do legs", "Legs session for 2026-12-25");
  await send("I said legs", "Legs session for 2026-12-25");
  await send("queue in a leg session for friday", "Legs session for 2026-12-25");
  data = await app.state();
  const legs = required(required(data.conversation.at(-1)).suggestions?.[0]);
  assert.ok(legs.type === "plan");
  assert.equal(legs.plannedDate, "2026-12-25");
  assert.ok(
    legs.items.every(
      (item) =>
        required(data.exercises.find((exercise) => exercise.id === item.exerciseId)).group ===
        "Legs & Glutes",
    ),
  );
  assert.equal(data.gymSessions.length, 1);
  await app.page
    .locator(".suggestion")
    .last()
    .getByRole("button", { name: "Accept suggestion", exact: true })
    .click();
  await expect(app.page.locator("dialog")).toContainText("will not start a workout");
  await app.page.getByRole("button", { name: "Accept plan", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 2");
  await app.page.reload();
  data = await app.state();
  assert.equal(data.gymSessions.length, 2);
  assert.equal(data.gymSessions[1]?.name, "Legs session");
  assert.equal(data.gymSessions[1]?.plannedDate, "2026-12-25");
  assert.equal(data.active, null);
  await app.navigate("Coach");
  const saved = data.conversation
    .flatMap((entry) => entry.suggestions || [])
    .find((proposal) => proposal.id === legs.id);
  assert.ok(saved?.type === "plan");
  assert.equal(saved.plannedDate, "2026-12-25");
  assert.equal(saved.state, "accepted");
});

test("model choices cannot override requested focus or invent unrelated assistance advice", async ({
  app,
}) => {
  await app.page.clock.setFixedTime(new Date("2026-12-20T12:00:00.000Z"));
  const result = await evaluateBrowser<{
    back: string[];
    legs: string[];
    date: string;
    saved: boolean;
    unrelated: string;
    invalid: number;
    unavailable: number;
    sameWeekday: string;
    explicitDate: string;
    shoulderOnly: boolean;
    namedExcluded: boolean;
    classifiedDate: string;
  }>(
    app.page,
    `async () => {
    const {LocalCoach}=await import('/src/services/coach.ts');
    const {defaults}=await import('/src/domain/store.ts');
    const {sessionRequest}=await import('/src/domain/coach-request.ts');
    const data=defaults(),coach=new LocalCoach();
    coach.engine={};
    const chest=data.exercises.findIndex(exercise=>exercise.name==='Chest Press');
    coach.infer=async()=>({items:[{exerciseIndex:chest}]});
    const back=await coach.ask('Plan a session for back training for today',data);
    const legs=await coach.ask('next friday, i want to do legs',data);
    coach.infer=async()=>({intent:'assistance'});
    const unrelated=await coach.ask('Can you explain my options?',data);
    const invalid=await coach.ask('Plan legs for 2026-02-30',data);
    const empty=defaults();empty.exercises=empty.exercises.map(exercise=>({...exercise,archived:exercise.group==='Back'||exercise.assisted}));
    const unavailable=await coach.ask('Plan a back session',empty);
    const sameWeekday=sessionRequest('Plan legs next Friday',data,false,new Date('2026-12-25T12:00:00.000Z')).plannedDate;
    const explicitDate=sessionRequest('Plan legs for 2027-01-01',data).plannedDate;
    const shoulder=sessionRequest('Plan shoulders, no chest',data);
    const excluded=sessionRequest('Plan full body without Chest Press',data);
    coach.infer=async(messages,schema)=>schema.properties.intent?{intent:'plan'}:
      Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,key==='extras'?[]:value.enum[0]]));
    const classified=await coach.ask('Next Friday please',data);
    return {
      back:back.suggestions[0].items.map(item=>data.exercises.find(exercise=>exercise.id===item.exerciseId).group),
      legs:legs.suggestions[0].items.map(item=>data.exercises.find(exercise=>exercise.id===item.exerciseId).group),
      date:legs.suggestions[0].plannedDate,saved:legs.savedData,unrelated:unrelated.message,
      invalid:invalid.suggestions.length,unavailable:unavailable.suggestions.length,sameWeekday,explicitDate,
      shoulderOnly:shoulder.indices.every(index=>/shoulder|delt|lateral/i.test(data.exercises[index].name)),
      namedExcluded:!excluded.indices.includes(chest),classifiedDate:classified.suggestions[0].plannedDate,
    };
  }`,
  );
  assert.ok(result.back.length >= 2 && result.back.every((group) => group === "Back"));
  assert.ok(result.legs.length >= 3 && result.legs.every((group) => group === "Legs & Glutes"));
  assert.equal(result.date, "2026-12-25");
  assert.equal(result.saved, true);
  assert.doesNotMatch(result.unrelated, /assistance/i);
  assert.equal(result.invalid, 0);
  assert.equal(result.unavailable, 0);
  assert.equal(result.sameWeekday, "2027-01-01");
  assert.equal(result.explicitDate, "2027-01-01");
  assert.equal(result.shoulderOnly, true);
  assert.equal(result.namedExcluded, true);
  assert.equal(result.classifiedDate, "2026-12-25");
});
