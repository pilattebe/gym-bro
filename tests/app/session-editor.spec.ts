import assert from "node:assert/strict";
import { expect, required, test, waitForSaved } from "../fixtures/app";
import { evaluateBrowser } from "../fixtures/browser";
import type { AppHarness } from "../fixtures/app";

async function mockListEditor(app: AppHarness, delayed = false): Promise<void> {
  await app.mockCoach();
  await evaluateBrowser(
    app.page,
    `async (delayed) => {
    const {LocalCoach}=await import('/src/services/coach.ts');
    window.editorRequests=[];window.editorResolvers=[];
    LocalCoach.prototype.infer=async function(messages){
      const context=JSON.parse(messages.at(-1).content);
      window.editorRequests.push(context);
      if(delayed) await new Promise(resolve=>window.editorResolvers.push(resolve));
      const items=context.currentList.map(row=>({
        item:row[0],exercise:row[1],sets:row[2],target:row[3],load:row[4],rest:row[5],
        state:row[6],setups:row[7]?.map(set=>({target:set[0],load:set[1],rest:set[2]}))||null,
      }));
      if(context.request.startsWith('add')){
        const leg=context.library.find(row=>row[1]==='Leg Press');
        items.push({item:null,exercise:leg[0],sets:2,target:12,load:45,rest:90,state:'pending',setups:null});
      }else for(const item of items) item.load=50;
      return {items};
    };
  }`,
    delayed,
  );
}

async function sendEdit(app: AppHarness, request: string): Promise<void> {
  await app.page
    .getByRole("textbox", { name: "Edit exercises with AI", exact: true })
    .fill(request);
  await app.page.getByRole("button", { name: "Update exercise list", exact: true }).click();
}

test("AI edits the latest manual draft and its exercises remain manually editable", async ({
  app,
}) => {
  await mockListEditor(app);
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await app.page.getByLabel("Session name", { exact: true }).fill("Reviewed session");
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  await app.page.getByLabel("Load (kg) 1", { exact: true }).fill("31");
  await app.page.getByLabel("Target reps 1", { exact: true }).fill("9");
  await sendEdit(app, "add Leg Press at 45 kg");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(2);
  await expect(app.page.getByLabel("Load (kg) 1", { exact: true })).toHaveValue("31");
  await expect(app.page.getByLabel("Load (kg) 2", { exact: true })).toHaveValue("45");
  await app.page.getByLabel("Load (kg) 2", { exact: true }).fill("52");
  await sendEdit(app, "set all loads to 50 kg");
  await expect(app.page.getByLabel("Load (kg) 2", { exact: true })).toHaveValue("50");
  const requests = await evaluateBrowser<{ lengths: number[]; loads: number[][]; target: number }>(
    app.page,
    `()=>({
      lengths:editorRequests.map(context=>context.currentList.length),
      loads:editorRequests.map(context=>context.currentList.map(row=>row[4])),
      target:editorRequests[0].currentList[0][3],
    })`,
  );
  assert.deepEqual(requests, { lengths: [1, 2], loads: [[31], [31, 52]], target: 9 });
  assert.equal((await app.state()).gymSessions.length, 0);
  assert.equal((await app.state()).conversation.length, 0);
  await app.page
    .locator("[data-editor-exercise]")
    .nth(1)
    .getByRole("button", { name: "Remove exercise", exact: true })
    .click();
  await app.page.getByRole("button", { name: "Queue session", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 1");
  const saved = await app.state();
  assert.equal(saved.gymSessions[0]?.exercises.length, 1);
  assert.equal(saved.gymSessions[0]?.exercises[0]?.load, 50);
  assert.equal(saved.gymSessions[0]?.name, "Reviewed session");
  assert.equal(saved.conversation.length, 0);
  assert.notEqual(saved.exercises.find((exercise) => exercise.name === "Seated Row")?.load, 50);
});

test("start opens the same list editor and only starts tracking after manual setup confirmation", async ({
  app,
}) => {
  await app.page.setViewportSize({ width: 390, height: 844 });
  await app.page.getByRole("button", { name: "Start a workout", exact: true }).click();
  await expect(app.page.getByRole("textbox", { name: "Edit exercises with AI" })).toBeVisible();
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(0);
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Add exercise", exact: true })
    .click();
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  await app.page.getByLabel("Load (kg) 1", { exact: true }).fill("27");
  await sendEdit(app, "add Leg Press");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(2);
  assert.equal((await app.state()).gymSessions.length, 0);
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Start session", exact: true })
    .click();
  await expect(app.page.locator("#setup-form")).toBeVisible();
  let data = await app.state();
  assert.equal(data.gymSessions[0]?.state, "active");
  assert.equal(data.gymSessions[0]?.exercises.length, 2);
  assert.equal(data.active, null);
  await app.page.getByText("Advanced settings", { exact: true }).click();
  await expect(app.page.getByLabel("Starting load (kg)", { exact: true })).toHaveValue("27");
  await app.page.getByLabel("Rep input mode").selectOption("manual");
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Start workout", exact: true })
    .click();
  await expect(app.page.locator("#live-status")).toContainText("Manual");
  data = await app.state();
  assert.equal(data.active?.load, 27);
  assert.equal(data.sessions.at(-1)?.gymSessionId, data.gymSessions[0]?.id);
});

test("last Friday copies visit order and every recorded set setting through save and execution", async ({
  app,
}) => {
  await app.page.clock.setFixedTime(new Date("2026-12-20T12:00:00.000Z"));
  await evaluateBrowser(
    app.page,
    `async()=>{
    const {createGymSession}=await import('/src/domain/sessions.ts');
    const {makeSet,uid}=await import('/src/domain/store.ts');
    const {Persistence}=await import('/src/services/persistence.ts');
    const data=await savedState(),date='2026-12-18T10:00:00.000Z';
    const names=['Seated Row','Leg Press'];
    const gym=createGymSession('Friday',names.map(name=>{
      const exercise=data.exercises.find(exercise=>exercise.name===name);
      return {...exercise,exerciseId:exercise.id};
    }));
    Object.assign(gym,{state:'completed',startedAt:date,completedAt:date,trainingDate:'2026-12-18'});
    gym.exercises.forEach((item,index)=>{
      item.state='completed';
      const setups=index===0?[{target:8,load:25,rest:30},{target:6,load:35,rest:75},{target:5,load:45,rest:90}]:[{target:12,load:90,rest:120}];
      const sets=setups.map(setup=>{
        const set=makeSet(setup);set.finished=true;set.duration=1000;
        set.reps=[{id:uid(),at:1000,duration:1000,source:'manual',positions:[]}];
        return set;
      });
      data.sessions.push({id:uid(),exerciseId:item.exerciseId,date,completedAt:date,
        gymSessionId:gym.id,gymExerciseId:item.id,sets});
    });
    data.gymSessions.push(gym);
    const persistence=new Persistence();await persistence.open();await persistence.replace(data);
    persistence.database.close();persistence.channel?.close();
  }`,
  );
  await app.page.reload();
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await app.page
    .locator("[data-editor-exercise]")
    .getByRole("button", { name: "Remove exercise" })
    .click();
  await sendEdit(app, "add the same exercises as last Friday");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(2);
  const data = await app.state();
  await expect(app.page.getByLabel("Exercise 1", { exact: true })).toHaveValue(
    required(data.exercises.find((exercise) => exercise.name === "Seated Row")).id,
  );
  await expect(app.page.getByLabel("Exercise 2", { exact: true })).toHaveValue(
    required(data.exercises.find((exercise) => exercise.name === "Leg Press")).id,
  );
  await app.page
    .locator("[data-editor-exercise]")
    .first()
    .getByText("Set-by-set settings", { exact: true })
    .click();
  await expect(app.page.getByLabel("Set 2 load (kg)", { exact: true })).toHaveValue("35");
  await app.page.getByRole("button", { name: "Queue session", exact: true }).click();
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 2");
  await app.page.reload();
  const saved = await app.state();
  const copied = required(saved.gymSessions.find((gym) => gym.state === "pending"));
  assert.deepEqual(copied.exercises[0]?.setups, [
    { target: 8, load: 25, rest: 30 },
    { target: 6, load: 35, rest: 75 },
    { target: 5, load: 45, rest: 90 },
  ]);
  assert.deepEqual(copied.exercises[1]?.setups, [{ target: 12, load: 90, rest: 120 }]);
  assert.notEqual(copied.exercises[0]?.id, saved.gymSessions[0]?.exercises[0]?.id);
  await app.page.getByRole("button", { name: "Start session", exact: true }).click();
  await app.page.getByRole("button", { name: "Set up exercise", exact: true }).first().click();
  await app.page.getByText("Advanced settings", { exact: true }).click();
  await app.page.getByLabel("Rep input mode").selectOption("manual");
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Start workout", exact: true })
    .click();
  await app.manualRep();
  await app.page.getByRole("button", { name: "Rest", exact: true }).click();
  await app.page.getByRole("button", { name: "Resume", exact: true }).click();
  let active = required((await app.state()).active);
  assert.deepEqual([active.load, active.target, active.rest], [35, 6, 75]);
  await app.page.getByRole("button", { name: "Edit exact load", exact: true }).click();
  await app.page.getByLabel("Load (kg)", { exact: true }).fill("40");
  await app.page.getByRole("button", { name: "Apply load", exact: true }).click();
  active = required((await app.state()).active);
  assert.equal(active.load, 40);
  await app.manualRep();
  await app.page.getByRole("button", { name: "Rest", exact: true }).click();
  await app.page.getByRole("button", { name: "Resume", exact: true }).click();
  const third = required((await app.state()).active);
  assert.deepEqual([third.load, third.target, third.rest], [40, 5, 90]);
});

test("pain-related removal affects only the draft and unavailable history never invents exercises", async ({
  app,
}) => {
  await app.page.clock.setFixedTime(new Date("2026-12-20T12:00:00.000Z"));
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  for (const [index, name] of ["Triceps Press", "Chest Press", "Leg Press"].entries()) {
    await app.page
      .locator("dialog")
      .getByRole("button", { name: "Add exercise", exact: true })
      .click();
    await app.page
      .getByLabel(`Exercise ${index + 2}`, { exact: true })
      .selectOption({ label: name });
  }
  const before = await app.state();
  await sendEdit(app, "remove Chest Press");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(3);
  await expect(app.page.getByLabel("Exercise 2", { exact: true })).toHaveValue(
    required(before.exercises.find((exercise) => exercise.name === "Triceps Press")).id,
  );
  await app.page
    .locator("dialog")
    .getByRole("button", { name: "Add exercise", exact: true })
    .click();
  await app.page.getByLabel("Exercise 4", { exact: true }).selectOption({ label: "Chest Press" });
  await sendEdit(app, "I have triceps pain, remove those exercises for today");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(2);
  const selected = await app.page
    .locator("[data-editor-exercise] select")
    .evaluateAll((elements) =>
      elements.map((element) => (element as HTMLSelectElement).selectedOptions[0]?.textContent),
    );
  assert.deepEqual(selected, ["Seated Row", "Leg Press"]);
  await sendEdit(app, "add the same exercises as last Friday");
  await expect(app.page.getByRole("region", { name: "Exercise list editor" })).toContainText(
    "No completed exercises were saved for 2026-12-18",
  );
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(2);
  assert.deepEqual(await app.state(), before);
});

test("targeted removals distinguish named exercises from muscle groups and do not guess exceptions", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    named: string[];
    triceps: string[];
    all: number;
    exception: boolean;
  }>(
    app.page,
    `async()=>{
      const {defaults}=await import('/src/domain/store.ts');
      const {sessionExercises}=await import('/src/domain/sessions.ts');
      const {savedListEdit}=await import('/src/domain/session-editing.ts');
      const data=defaults(),names=['Seated Row','Leg Press','Triceps Press','Chest Press','Converging Chest Press'];
      const current=sessionExercises(names.map(name=>{const exercise=data.exercises.find(exercise=>exercise.name===name);return {...exercise,exerciseId:exercise.id};}));
      const selected=request=>savedListEdit(request,current,data,[]);
      const list=items=>items.map(item=>data.exercises.find(exercise=>exercise.id===item.exerciseId).name);
      return {named:list(selected('remove Converging Chest Press')),triceps:list(selected('remove all triceps exercises')),all:selected('remove all exercises').length,exception:selected('remove all except Seated Row')===null};
    }`,
  );
  assert.deepEqual(result, {
    named: ["Seated Row", "Leg Press", "Triceps Press", "Chest Press"],
    triceps: ["Seated Row", "Leg Press"],
    all: 0,
    exception: true,
  });
});

test("late AI results never replace manual edits, a newer dialog, or a saved draft", async ({
  app,
}) => {
  await mockListEditor(app, true);
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await app.page.getByLabel("Exercise 1", { exact: true }).selectOption({ label: "Seated Row" });
  await sendEdit(app, "add Leg Press at 45 kg");
  await app.page.waitForFunction("editorResolvers.length === 1");
  await app.page.getByLabel("Load (kg) 1", { exact: true }).fill("55");
  await app.page.getByRole("textbox", { name: "Edit exercises with AI" }).fill("a new request");
  await evaluateBrowser(app.page, "editorResolvers[0]()");
  await expect(app.page.getByRole("region", { name: "Exercise list editor" })).toContainText(
    "Your draft changed while AI was working",
  );
  await expect(app.page.getByLabel("Load (kg) 1", { exact: true })).toHaveValue("55");
  await expect(app.page.getByRole("textbox", { name: "Edit exercises with AI" })).toHaveValue(
    "a new request",
  );
  await sendEdit(app, "add Leg Press at 45 kg");
  await app.page.waitForFunction("editorResolvers.length === 2");
  await app.page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await evaluateBrowser(app.page, "editorResolvers[1]()");
  await expect(app.page.locator("[data-editor-exercise]")).toHaveCount(1);
  await sendEdit(app, "add Leg Press at 45 kg");
  await app.page.waitForFunction("editorResolvers.length === 3");
  await app.page.getByRole("button", { name: "Queue session", exact: true }).click();
  await evaluateBrowser(app.page, "editorResolvers[2]()");
  await waitForSaved(app.page, "async()=> (await savedState()).gymSessions.length === 1");
  assert.equal((await app.state()).gymSessions[0]?.exercises.length, 1);
  await expect(app.page.locator("dialog[open]")).toHaveCount(0);
});

test("model list boundaries preserve recorded blocks and reject invented or duplicate items", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    rejected: number;
    unchanged: boolean;
    complete: boolean;
    oversized: boolean;
    lastFriday: string;
  }>(
    app.page,
    `async()=>{
    const {defaults}=await import('/src/domain/store.ts');
    const {sessionExercises}=await import('/src/domain/sessions.ts');
    const {parseEditedList,historyDate}=await import('/src/domain/session-editing.ts');
    const {boundedMessages}=await import('/src/services/coach.ts');
    const data=defaults(),current=sessionExercises(data.exercises.slice(0,2).map(exercise=>({...exercise,exerciseId:exercise.id})));
    current[0].state='completed';
    const before=JSON.stringify(current);
    const rows=current.map((item,index)=>({item:index,exercise:index,sets:item.sets,target:item.target,load:item.load,rest:item.rest,state:item.state,setups:null}));
    const invalid=[
      {items:rows.slice(1)},
      {items:[{...rows[0],load:999},rows[1]]},
      {items:[rows[1],rows[0]]},
      {items:[rows[0],{...rows[1],exercise:999}]},
      {items:[rows[0],rows[1],rows[1]]},
      {items:[...rows,{...rows[1],item:null,state:'active'}]},
    ];
    let rejected=0;for(const value of invalid){try{parseEditedList(value,current,data);}catch{rejected++;}}
    const valid=parseEditedList({items:rows},current,data);
    const content=JSON.stringify({kind:'exercise-list-edit',currentList:rows,request:'keep the list'});
    const bounded=boundedMessages([{role:'system',content:'Return a list'},{role:'user',content}],320);
    let oversized=false;try{boundedMessages([{role:'system',content:'Return a list'},{role:'user',content:JSON.stringify({kind:'exercise-list-edit',currentList:['x'.repeat(5000)]})}],320);}catch{oversized=true;}
    return {rejected,unchanged:JSON.stringify(current)===before,complete:bounded[1].content===content&&valid[0].id===current[0].id,oversized,lastFriday:historyDate('same as last Friday',new Date('2026-12-18T12:00:00Z'))};
  }`,
  );
  assert.deepEqual(result, {
    rejected: 6,
    unchanged: true,
    complete: true,
    oversized: true,
    lastFriday: "2026-12-11",
  });
});

test("the real inference boundary receives the full list and add-only requests cannot change existing settings", async ({
  app,
}) => {
  const result = await evaluateBrowser<{
    load: number;
    fullList: boolean;
    unchanged: boolean;
    protected: number;
  }>(
    app.page,
    `async()=>{
      const {defaults}=await import('/src/domain/store.ts');
      const {sessionExercises}=await import('/src/domain/sessions.ts');
      const {parseEditedList}=await import('/src/domain/session-editing.ts');
      const {LocalCoach}=await import('/src/services/coach.ts');
      const {editSessionList}=await import('/src/services/session-editor.ts');
      const data=defaults(),before=JSON.stringify(data),current=sessionExercises([{...data.exercises[0],exerciseId:data.exercises[0].id}]);
      const item=current[0],row={item:0,exercise:0,sets:item.sets,target:item.target,load:item.load,rest:item.rest,state:'pending',setups:null};
      let context;
      const coach=new LocalCoach();
      coach.engine={chat:{completions:{create:async request=>{
        context=JSON.parse(request.messages.at(-1).content);
        return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:[{...row,load:50}]})}}]};
      }}}};
      const edited=await editSessionList(coach,'set all loads to 50 kg',current,data);
      let protectedCount=0;
      const invalid=[
        [{items:[]},'add Leg Press at 45 kg'],
        [{items:[{...row,load:51}]},'add Leg Press at 45 kg'],
        [{items:[{...row,load:51}]},'remove the last exercise'],
      ];
      for(const [value,request] of invalid){try{parseEditedList(value,current,data,request);}catch{protectedCount++;}}
      return {load:edited.items[0].load,fullList:context.currentList.length===1&&context.currentList[0][4]===item.load&&context.request==='set all loads to 50 kg',unchanged:JSON.stringify(data)===before,protected:protectedCount};
    }`,
  );
  assert.deepEqual(result, { load: 50, fullList: true, unchanged: true, protected: 3 });
});
