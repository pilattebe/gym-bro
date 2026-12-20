import assert from "node:assert/strict";
import { expect, test, waitForSaved } from "../fixtures/app";
import { evaluateBrowser } from "../fixtures/browser";

test("manual per-set edits survive templates and backups while aggregate edits only replace the queued copy", async ({
  app,
}) => {
  await evaluateBrowser(
    app.page,
    `async()=>{
    const {sessionExercises}=await import('/src/domain/sessions.ts');
    const {Persistence}=await import('/src/services/persistence.ts');
    const data=await savedState(),exercise=data.exercises.find(exercise=>exercise.name==='Seated Row');
    data.templates=[{id:'prescribed',name:'Saved sets',exercises:sessionExercises([{
      exerciseId:exercise.id,sets:2,target:8,load:25,rest:30,
      setups:[{target:8,load:25,rest:30},{target:6,load:35,rest:75}],
    }])}];
    const persistence=new Persistence();await persistence.open();await persistence.replace(data);
    persistence.database.close();persistence.channel?.close();
  }`,
  );
  await app.page.reload();
  await app.page.getByRole("button", { name: "Edit template", exact: true }).click();
  await app.page.getByText("Set-by-set settings", { exact: true }).click();
  await app.page.getByLabel("Set 2 load (kg)", { exact: true }).fill("37");
  await app.page.getByRole("button", { name: "Save template", exact: true }).click();
  await waitForSaved(
    app.page,
    "async()=> (await savedState()).templates[0].exercises[0].setups[1].load === 37",
  );
  await app.page.reload();
  await app.page.getByRole("button", { name: "Queue session", exact: true }).click();
  await app.page.getByText("Set-by-set settings", { exact: true }).click();
  await expect(app.page.getByLabel("Set 2 load (kg)", { exact: true })).toHaveValue("37");
  await app.page.getByLabel("Load (kg) 1", { exact: true }).fill("40");
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Queue session", exact: true })
    .click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 1");
  const data = await app.state();
  assert.equal(data.gymSessions[0]?.exercises[0]?.load, 40);
  assert.equal(data.gymSessions[0]?.exercises[0]?.setups, undefined);
  assert.equal(data.templates[0]?.exercises[0]?.setups?.[1]?.load, 37);
  const restored = await evaluateBrowser<{ loads: number[]; stable: boolean }>(
    app.page,
    `async()=>{
    const {defaults,validate,snapshot,merge}=await import('/src/domain/store.ts');
    const data=validate(snapshot(await savedState()));
    const merged=merge(defaults(),data),again=merge(merged,data);
    return {loads:merged.templates[0].exercises[0].setups.map(set=>set.load),stable:JSON.stringify(merged)===JSON.stringify(again)};
  }`,
  );
  assert.deepEqual(restored, { loads: [25, 37], stable: true });
});
