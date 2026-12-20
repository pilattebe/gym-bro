import { evaluateBrowser } from "../fixtures/browser.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  contains,
  expect,
  field,
  KEY,
  parseJSON,
  range,
  required,
  SENSOR_INIT,
  test,
  truthy,
  waitForSaved,
} from "../fixtures/app.js";

test("corrupt_storage_preserved", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const original = '{"version":1,"broken":true}';
  await evaluateBrowser<unknown>(
    self.page,
    "async()=>{await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('gym-bro');r.onsuccess=resolve;r.onerror=reject;});}",
  );
  await self.page.addInitScript(
    "localStorage.setItem(" + JSON.stringify(KEY) + ", " + JSON.stringify(original) + ");",
  );
  await self.page.reload();
  await expect(self.page.locator("#storage-warning")).toContainText("preserved");
  assert.deepStrictEqual(
    await evaluateBrowser<unknown>(self.page, "(key)=>localStorage.getItem(key)", KEY),
    original,
  );
  await self.navigate("Settings");
  const infoPromise = self.page.waitForEvent("download");
  await self.page.getByRole("button", { name: "Export unreadable original data" }).click();
  const info = await infoPromise;
  assert.deepStrictEqual(await readFile(await info.path(), "utf8"), original);
});

test("backup_replace_merge_invalid", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start();
  await evaluateBrowser<unknown>(self.page, "cycle(1000)");
  await self.finish();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  await self.navigate("Settings");
  const infoPromise = self.page.waitForEvent("download");
  await self.page.getByRole("button", { name: "Export complete backup" }).click();
  const info = await infoPromise;
  const backup = await readFile(await info.path());
  const original = await self.state();
  await self.page.locator("#import-file").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1}'),
  });
  await expect(self.page.locator("#toast")).toContainText("Import rejected");
  assert.deepStrictEqual(await self.state(), original);
  const unsafe = parseJSON(backup);
  required(unsafe.exercises[0])["id"] = '"><img src=x onerror=alert(1)>';
  await self.page.locator("#import-file").setInputFiles({
    name: "unsafe.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(unsafe)),
  });
  await expect(self.page.locator("#toast")).toContainText("Import rejected");
  assert.deepStrictEqual(await self.state(), original);
  await self.page
    .locator("#import-file")
    .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: backup });
  await expect(self.page.locator("dialog")).toBeVisible();
  await expect(self.page.locator("dialog")).toContainText("29 exercises");
  await self.page.getByRole("combobox", { name: "Import mode" }).selectOption("replace");
  await self.page.getByLabel("I understand", { exact: false }).check();
  await self.page.getByRole("button", { name: "Confirm import" }).click();
  await expect(self.page.locator("dialog")).not.toBeVisible();
  assert.deepStrictEqual(await self.state(), original);
  await self.navigate("Settings");
  await self.page
    .locator("#import-file")
    .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: backup });
  await expect(self.page.locator("dialog")).toBeVisible();
  await self.page.getByLabel("I understand", { exact: false }).check();
  await self.page.getByRole("button", { name: "Confirm import" }).click();
  await expect(self.page.locator("dialog")).not.toBeVisible();
  assert.deepStrictEqual(await self.state(), original);
  await self.navigate("Settings");
  const changed = parseJSON(backup);
  required(changed.exercises[0])["name"] = "Changed row";
  required(required(changed.sessions[0]).sets[0])["load"] = 45;
  await self.page.locator("#import-file").setInputFiles({
    name: "changed.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(changed)),
  });
  await expect(self.page.locator("dialog")).toBeVisible();
  await self.page.getByLabel("I understand", { exact: false }).check();
  await self.page.getByRole("button", { name: "Confirm import" }).click();
  const merged = await self.state();
  assert.deepStrictEqual(merged.exercises.length, 30);
  assert.deepStrictEqual(merged.sessions.length, 2);
  assert.notDeepStrictEqual(
    required(required(required(merged.sessions[0]).sets[0]).reps[0]).id,
    required(required(required(merged.sessions[1]).sets[0]).reps[0]).id,
  );
});

test("storage_quota_failure_visible", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    "() => { IDBObjectStore.prototype.put = () => { throw new DOMException('Full','QuotaExceededError'); }; }",
  );
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Add exercise", exact: true }).click();
  await self.page.getByLabel("Exercise name", { exact: true }).fill("Unsaved row");
  await self.page.getByRole("button", { name: "Save exercise" }).click();
  await expect(self.page.locator("#storage-warning")).toContainText("could not be saved");
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
});

test("storage_read_failure_does_not_overwrite", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const original = await self.state();
  await self.page.addInitScript(
    "window.originalOpen=indexedDB.open.bind(indexedDB);indexedDB.open = () => { throw new DOMException('Blocked','SecurityError'); };",
  );
  await self.page.reload();
  await expect(self.page.locator("#storage-warning")).toContainText("not been replaced");
  await self.navigate("Settings");
  await expect(self.page.getByRole("button", { name: "Export complete backup" })).toBeDisabled();
  await self.page
    .getByLabel("Global instructions", { exact: true })
    .fill("Must not overwrite saved data.");
  await expect(self.page.locator("#storage-warning")).toContainText("preserved");
  await evaluateBrowser<unknown>(self.page, "indexedDB.open=originalOpen");
  const stored = await evaluateBrowser<unknown>(self.page, "savedState()");
  assert.deepStrictEqual(stored, original);
});

test("legacy_migration_preserves_customization_and_deletions", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    length: number;
    legacy: {
      id: string;
      load: number;
    };
  }>(
    self.page,
    `async ()=>{
          const {defaults,validate,migrate}=await import('/src/domain/store.ts');
          const old=defaults();delete old.catalogVersion;old.exercises=old.exercises.slice(0,4);
          old.exercises[0].name='Seated cable row';old.exercises[0].id='legacy-row';old.exercises[0].load=35;
          for(const e of old.exercises){delete e.group;delete e.sets;delete e.assisted;}
          delete old.settings.mode;delete old.settings.inactivity;delete old.settings.coachAutoLoad;
          const upgraded=migrate(validate(old));validate(upgraded);
          return {length:upgraded.exercises.length,legacy:upgraded.exercises[0],mode:upgraded.settings.mode};
        }`,
  );
  assert.deepStrictEqual(result.length, 29);
  assert.deepStrictEqual(result.legacy.id, "legacy-row");
  assert.deepStrictEqual(result.legacy.load, 35);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Chest Press", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.state();
  await self.page.reload();
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
  assert.ok(
    truthy(
      required(
        (
          await (async () => {
            const __collected = [];
            for (const e of (await self.state()).exercises) {
              if (e.name === "Chest Press") {
                __collected.push(e);
              }
            }
            return __collected;
          })()
        )[0],
      ).archived,
    ),
  );
});

test("plan_backup_identity_and_reference_remapping", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    first: {
      exercises: {
        name: unknown;
        id: unknown;
      }[];
      planSession: {
        id: string;
      };
      plan: {
        exerciseId: unknown;
      }[];
    };
    preserved: {
      planSession: {
        id: string;
      };
    };
    legacy: {
      plan: {
        state: string;
      }[];
    };
    rejected: number;
    twice: {
      plan: unknown;
    };
  }>(
    self.page,
    `async()=>{
          const {defaults,migrate,validate,merge}=await import('/src/domain/store.ts');
          const incoming=defaults(),e=incoming.exercises[0];
          e.name='Different machine';
          incoming.plan=[{id:'planned-item',state:'pending',exerciseId:e.id,sets:3,target:8,load:30,rest:45}];
          incoming.planSession={id:'accepted-plan',completedAt:null};
          const first=merge(defaults(),incoming),twice=merge(first,incoming);
          const different=structuredClone(incoming);different.planSession.id='another-plan';
          const preserved=merge(twice,different);
          let rejected=0;
          for(const mutate of [d=>d.plan[0].state='invented',d=>d.planSession.completedAt='not-a-date']){
            const invalid=structuredClone(first);mutate(invalid);try{validate(invalid)}catch{rejected++}
          }
          return {first,twice,preserved,rejected,legacy:migrate(validate({...defaults(),plan:[{exerciseId:e.id,sets:3,target:8,load:30,rest:45}]}))};
        }`,
  );
  assert.deepStrictEqual(result.first.planSession.id, "accepted-plan");
  assert.deepStrictEqual(result.twice.plan, result.first.plan);
  assert.deepStrictEqual(result.preserved.planSession.id, "accepted-plan");
  const planned_id = required(result.first.plan[0]).exerciseId;
  assert.deepStrictEqual(
    required(
      (
        await (async () => {
          const __collected = [];
          for (const e of result.first.exercises) {
            if (e.id === planned_id) {
              __collected.push(e.name);
            }
          }
          return __collected;
        })()
      )[0],
    ),
    "Different machine",
  );
  assert.deepStrictEqual(required(result.legacy.plan[0]).state, "pending");
  assert.deepStrictEqual(result.rejected, 2);
});

test("saved_proposal_import_remaps_conflicts_and_keeps_latest_decision", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    first: {
      conversation: {
        suggestions: {
          id: unknown;
          items: {
            exerciseId: unknown;
          }[];
          state: unknown;
          sourceSessionId: unknown;
        }[];
      }[];
      sessions: {
        id: unknown;
      }[];
      planSession: {
        proposalId: unknown;
      };
    };
    preserved: {
      conversation: {
        suggestions: {
          state: string;
        }[];
      }[];
    };
    rejected: number;
    twice: unknown;
  }>(
    self.page,
    `async()=>{
          const {defaults,makeSet,merge,validate}=await import('/src/domain/store.ts');
          const current=defaults(),e=current.exercises[0],date='2026-12-19T10:00:00.000Z';
          const set=makeSet({target:1,load:e.load,rest:60});
          Object.assign(set,{finished:true,duration:1000,reps:[{id:'rep',at:1000,duration:1000,source:'manual',load:e.load,positions:[]}]});
          current.sessions=[{id:'record',exerciseId:e.id,date,completedAt:date,sets:[set]}];
          current.conversation=[{role:'assistant',date,content:'Proposed plan.',suggestions:[{id:'proposal',type:'plan',state:'pending',
            sourceSessionId:'record',items:[{exerciseId:e.id,sets:3,target:8,load:30,rest:45}]}]}];
          const incoming=structuredClone(current);incoming.exercises[0].name='Different machine';
          Object.assign(incoming.conversation[0].suggestions[0],{state:'accepted',decidedAt:date,userResponse:'Accepted plan.'});
          incoming.conversation.push({role:'user',date,content:'Accepted plan.'});
          incoming.plan=[{id:'planned-item',state:'pending',exerciseId:e.id,sets:3,target:8,load:30,rest:45}];
          incoming.planSession={id:'accepted-plan',proposalId:'proposal',completedAt:null};
          const first=merge(current,incoming),twice=merge(first,incoming);
          const older=structuredClone(incoming);Object.assign(older.conversation[0].suggestions[0],{state:'denied',decidedAt:'2026-12-18T10:00:00.000Z',userResponse:'Declined earlier.'});
          const preserved=merge(twice,older);
          let rejected=0;
          for(const mutate of [d=>d.conversation[0].suggestions[0].items[0].exerciseId='missing',
            d=>d.conversation[0].suggestions[0].state='invented',
            d=>d.conversation.push(structuredClone(d.conversation[0]))]){
            const invalid=structuredClone(current);mutate(invalid);try{validate(invalid)}catch{rejected++}
          }
          return {first,twice,preserved,rejected};
        }`,
  );
  assert.deepStrictEqual(result.first, result.twice);
  assert.deepStrictEqual(result.first.sessions.length, 2);
  const proposals = required(result.first.conversation[0]).suggestions;
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const p of proposals) {
        __collected.push(p.state);
      }
      return __collected;
    })(),
    ["pending", "accepted"],
  );
  assert.notDeepStrictEqual(required(proposals[0]).id, required(proposals[1]).id);
  assert.deepStrictEqual(result.first.planSession.proposalId, required(proposals[1]).id);
  const source = required(
    (
      await (async () => {
        const __collected = [];
        for (const s of result.first.sessions) {
          if (s.id === required(proposals[1]).sourceSessionId) {
            __collected.push(s);
          }
        }
        return __collected;
      })()
    )[0],
  );
  assert.deepStrictEqual(
    field(source, "exerciseId"),
    required(required(proposals[1]).items[0]).exerciseId,
  );
  assert.deepStrictEqual(
    required(required(result.preserved.conversation[0]).suggestions[1]).state,
    "accepted",
  );
  assert.deepStrictEqual(result.rejected, 3);
});

test("conflicting_imports_are_idempotent_and_remap_references", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    repsUnique: number;
    first: unknown;
    second: unknown;
    exerciseId: unknown;
    nextId: unknown;
    adviceId: unknown;
  }>(
    self.page,
    `async()=>{
          const {defaults,migrate,merge,uid}=await import('/src/domain/store.ts');
          const original=defaults(),e=original.exercises[0];
          original.sessions=[{id:uid(),exerciseId:e.id,date:'2026-12-18T23:30:00.000Z',completedAt:'2026-12-18T23:35:00.000Z',
            sets:[{id:uid(),target:10,load:e.load,rest:60,duration:1000,finished:true,
              reps:[{id:uid(),at:1000,duration:1000,source:'manual'}],
              coach:{status:'ready',message:'Hold.',suggestions:[{id:uid(),type:'load',exerciseId:e.id,value:e.load,reason:'Recorded.',state:'pending'}]}}],
            nextExercise:{status:'ready',message:'Next.',exerciseId:e.id}}];
          original.plan=[{exerciseId:e.id,sets:3,target:10,load:e.load,rest:60}];
          migrate(original);
          const changed=structuredClone(original);changed.exercises[0].name='Changed press';
          const once=merge(original,changed),twice=merge(once,changed);
          const last=twice.sessions.at(-1);
          return {first:[once.exercises.length,once.sessions.length,once.plan.length],second:[twice.exercises.length,twice.sessions.length,twice.plan.length],
            exerciseId:last.exerciseId,nextId:last.nextExercise.exerciseId,adviceId:last.sets[0].coach.suggestions[0].exerciseId,
            repsUnique:new Set(twice.sessions.flatMap(s=>s.sets.flatMap(set=>set.reps.map(r=>r.id)))).size};
        }`,
  );
  assert.deepStrictEqual(result.first, result.second);
  assert.deepStrictEqual(result.exerciseId, result.nextId);
  assert.deepStrictEqual(result.exerciseId, result.adviceId);
  assert.deepStrictEqual(result.repsUnique, 2);
});

test("machine_positions_and_load_are_snapshotted_between_reps", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByText("Advanced settings", { exact: true }).click();
  for (const _ of range(3)) {
    await self.page.getByRole("button", { name: "Add position setting", exact: false }).click();
  }
  const rows = self.page.locator("[data-position-id]");
  for (const [i, label] of ["Seat", "Backrest", "Pad", "Handle"].map(
    (item, index) => [index, item] as const,
  )) {
    await rows.nth(i).getByLabel("Setting name", { exact: true }).fill(label);
    await rows
      .nth(i)
      .getByLabel("Position", { exact: true })
      .fill(String(i + 1));
  }
  await self.page.getByLabel("Machine notes", { exact: true }).fill("Private machine reminder");
  await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
  await self.navigate("Overview");
  await self.start(60, true, 10, true);
  await self.page.getByRole("button", { name: "UP", exact: true }).click();
  await expect(
    self.page.getByRole("button", { name: "Increase load", exact: true }),
  ).toBeDisabled();
  await self.page
    .getByRole("button", { name: "Increase load", exact: true })
    .dispatchEvent("click");
  assert.deepStrictEqual(required((await self.state()).active).load, 27.2);
  await self.page.getByRole("button", { name: "DOWN", exact: true }).click();
  await self.page.getByRole("button", { name: "Increase load", exact: true }).click();
  await self.page.locator("[data-action='live-positions']").click();
  await self.page.getByLabel("Seat position", { exact: true }).fill("6");
  await self.page.getByRole("button", { name: "Apply positions", exact: true }).click();
  await self.manualRep();
  await self.finish();
  const s = required((await self.state()).sessions[0]);
  const reps = await (async () => {
    const __collected = [];
    for (const set_ of s.sets) {
      for (const r of set_.reps) {
        __collected.push(r);
      }
    }
    return __collected;
  })();
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const set_ of s.sets) {
        __collected.push(set_.load);
      }
      return __collected;
    })(),
    [27.2, 34],
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const set_ of s.sets) {
        __collected.push(set_.reps.length);
      }
      return __collected;
    })(),
    [1, 1],
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const r of reps) {
            __collected.push(!contains(r, "load"));
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const r of reps) {
        __collected.push(required(r.positions[0]).value);
      }
      return __collected;
    })(),
    ["1", "6"],
  );
  assert.deepStrictEqual(required(reps[0]).positions.length, 4);
  assert.ok(!contains(JSON.stringify(s), "Private machine reminder"));
  await expect(self.page.locator(".session-dialog")).toContainText("Seat: 1");
  await expect(self.page.locator(".session-dialog")).toContainText("Seat: 6");
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/positions-history-" + self.browserName + ".png")),
  });
});

test("transactional_failure_and_stale_window_preserve_records", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await self.state();
  const result = await evaluateBrowser<{
    afterStale: {
      settings: {
        goals: string;
      };
      sessions: {
        sets: {
          load: number;
        }[];
      }[];
    };
    failed: unknown;
    afterFailure: unknown;
    original: unknown;
    stale: unknown;
  }>(
    self.page,
    `async()=>{
          const {Persistence}=await import('/src/services/persistence.ts');
          const a=new Persistence(),b=new Persistence();
          await a.open();await b.open();const original=await a.read();await b.read();
          const changed=structuredClone(original);changed.settings.goals='Atomic replacement';
          changed.sessions[0].sets[0].load=999;
          const put=IDBObjectStore.prototype.put;let failed=false,stale=false;
          IDBObjectStore.prototype.put=function(...args){
            if(this.name==='sessions')throw new Error('Simulated session storage failure');
            return put.apply(this,args);
          };
          try{await a.replace(changed)}catch{failed=true}
          finally{IDBObjectStore.prototype.put=put}
          const afterFailure=await a.read();
          await a.write(changed);
          try{await b.write(original)}catch(error){stale=error.message.includes('another window')}
          const afterStale=await a.read();
          a.channel?.close();b.channel?.close();a.database.close();b.database.close();
          return {failed,stale,original,afterFailure,afterStale};
        }`,
  );
  assert.ok(truthy(result.failed));
  assert.deepStrictEqual(result.afterFailure, result.original);
  assert.ok(truthy(result.stale));
  assert.deepStrictEqual(result.afterStale.settings.goals, "Atomic replacement");
  assert.deepStrictEqual(required(required(result.afterStale.sessions[0]).sets[0]).load, 999);
});

test("failed_import_preserves_displayed_and_saved_data", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  const original = await self.state();
  const incoming = parseJSON(JSON.stringify(original));
  required(incoming.exercises[0])["name"] = "Must not appear";
  await self.navigate("Settings");
  await self.page.locator("#import-file").setInputFiles({
    name: "failure.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(incoming)),
  });
  await self.page.getByLabel("Import mode").selectOption("replace");
  await self.page.getByRole("checkbox").last().check();
  await evaluateBrowser<unknown>(
    self.page,
    `()=>{
          window.originalPut=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(...args){
            if(this.name==='sessions')throw new Error('Simulated failed import');
            return originalPut.apply(this,args);
          };
        }`,
  );
  try {
    await self.page.getByRole("button", { name: "Confirm import", exact: true }).click();
    await expect(self.page.locator("#toast")).toContainText("Import could not be saved");
    assert.deepStrictEqual(await self.state(), original);
  } finally {
    await evaluateBrowser<unknown>(self.page, "()=>{IDBObjectStore.prototype.put=originalPut}");
  }
  await self.navigate("Exercises");
  await expect(
    self.page.getByRole("button", { name: "Edit Chest Press", exact: true }),
  ).toBeVisible();
  await expect(
    self.page.getByRole("button", { name: "Edit Must not appear", exact: true }),
  ).toHaveCount(0);
});

test("legacy_migration_preserves_original_on_failed_commit", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    error: string;
    damaged: unknown;
    preserved: unknown;
    original: unknown;
  }>(
    self.page,
    `async()=>{
          const {Persistence}=await import('/src/services/persistence.ts'),{defaults,KEY}=await import('/src/domain/store.ts');
          const original=JSON.stringify(defaults());localStorage.setItem(KEY,original);
          const p=new Persistence();p.read=async()=>null;
          p.write=async()=>{throw new Error('Simulated transaction failure')};
          const loaded=await p.load(),preserved=localStorage.getItem(KEY);
          p.channel?.close();p.database.close();localStorage.removeItem(KEY);
          return {damaged:loaded.damaged,error:loaded.error,original,preserved};
        }`,
  );
  assert.ok(truthy(result.damaged));
  assert.deepStrictEqual(result.preserved, result.original);
  assert.ok(contains(result.error, "not been replaced"));
});

test("legacy_storage_migrates_after_commit_and_survives_reload", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const original = await self.state();
  required(original.exercises[0])["name"] = "My legacy chest press";
  const phone = Object.fromEntries(
    await (async () => {
      const __collected = [];
      for (const [k, v] of Object.entries(required(self.playwright.devices["iPhone 17 Pro"]))) {
        if (k !== "defaultBrowserType") {
          __collected.push([k, v] as const);
        }
      }
      return __collected;
    })(),
  );
  const context = await self.newContext({ ...phone });
  await context.addInitScript(SENSOR_INIT);
  await context.addInitScript(
    `
          if(!sessionStorage.getItem('legacy-fixture')){
            localStorage.setItem(` +
      JSON.stringify(KEY) +
      ", " +
      JSON.stringify(JSON.stringify(original)) +
      `);
            sessionStorage.setItem('legacy-fixture','1');
          }
        `,
  );
  const page = await context.newPage();
  try {
    await page.goto(baseURL);
    await expect(page.getByRole("heading", { name: "Ready to train?" })).toBeVisible();
    await page.waitForFunction(
      "document.querySelector('#save-status')?.textContent === 'Saved on device'",
    );
    assert.equal(
      (await evaluateBrowser<unknown>(page, "(key)=>localStorage.getItem(key)", KEY)) ?? null,
      null,
    );
    assert.deepStrictEqual(await evaluateBrowser<unknown>(page, "savedState()"), original);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Ready to train?" })).toBeVisible();
    assert.deepStrictEqual(await evaluateBrowser<unknown>(page, "savedState()"), original);
  } finally {
    await context.close();
  }
});

test("legacy_mixed_load_sets_split_without_losing_reps", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    data: {
      sessions: {
        sets: {
          reps: {
            id: unknown;
            at: unknown;
          }[];
          load: unknown;
          duration: unknown;
        }[];
      }[];
    };
    counts: unknown[];
    stable: unknown;
    emptyPlan: unknown;
  }>(
    self.page,
    `async()=>{
          const {defaults,makeSet,migrate,validate,merge,snapshot}=await import('/src/domain/store.ts');
          const d=defaults(),e=d.exercises[0],set=makeSet(e);
          Object.assign(set,{duration:4000,finished:true,effort:7,reps:[30,40,30].map((load,i)=>({
            id:'legacy-rep-'+i,at:(i+1)*1000,duration:1000,source:'manual',load,positions:[{id:'seat',label:'Seat',value:String(i)}]}))});
          d.sessions=[{id:'legacy-session',exerciseId:e.id,date:'2026-12-18T12:00:00Z',completedAt:'2026-12-18T12:05:00Z',sets:[set]}];
          const original=structuredClone(d),first=migrate(validate(d)),before=JSON.stringify(first);
          migrate(first);const once=merge(first,original),twice=merge(once,original);
          const empty=defaults();empty.planSession={id:'empty-plan',completedAt:null};
          empty.plan=[{id:'empty-item',state:'completed',exerciseId:e.id,sets:5,target:10,load:30,rest:60}];
          empty.sessions=[{...original.sessions[0],sets:[],planId:'empty-plan',planItemId:'empty-item'}];
          const emptyPlan=migrate(validate(empty));
          return {data:snapshot(first),stable:JSON.stringify(first)===before,counts:[once.sessions.length,twice.sessions.length],
            emptyPlan:{sessions:emptyPlan.sessions.length,state:emptyPlan.plan[0].state}};
        }`,
  );
  const sets = required(result.data.sessions[0]).sets;
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of sets) {
        __collected.push(s.load);
      }
      return __collected;
    })(),
    [30, 40, 30],
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of sets) {
        __collected.push(s.duration);
      }
      return __collected;
    })(),
    [1000, 1000, 2000],
  );
  assert.deepStrictEqual(
    await (async () => {
      const __collected = [];
      for (const s of sets) {
        for (const r of s.reps) {
          __collected.push(r.id);
        }
      }
      return __collected;
    })(),
    ["legacy-rep-0", "legacy-rep-1", "legacy-rep-2"],
  );
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const s of sets) {
            for (const r of s.reps) {
              __collected.push(!contains(r, "load") && r.at === 1000);
            }
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  assert.deepStrictEqual(field(required(sets.at(-1)), "effort"), 7);
  assert.ok(truthy(result.stable));
  assert.deepStrictEqual(result.counts, [1, 1]);
  assert.deepStrictEqual(result.emptyPlan, { sessions: 0, state: "pending" });
});

test("blank_positions_rejected_and_invalid_snapshots_not_committed", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByText("Advanced settings", { exact: true }).click();
  await self.page.getByLabel("Setting name", { exact: true }).fill("   ");
  await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
  await expect(self.page.locator("#toast")).toContainText("Give every machine position a name");
  assert.deepStrictEqual(
    required(
      required(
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
      ).positions[0],
    ).label,
    "Seat",
  );
  const result = await evaluateBrowser<{
    error: string;
    before: unknown;
    after: unknown;
  }>(
    self.page,
    `async()=>{
          const {Persistence}=await import('/src/services/persistence.ts');
          const p=new Persistence();await p.open();const before=await p.read(),bad=structuredClone(before);
          bad.exercises[0].positions[0].label='';let error;
          try{await p.write(bad)}catch(e){error=e.message}
          const after=await p.read();p.channel?.close();p.database.close();
          return {before,after,error};
        }`,
  );
  assert.deepStrictEqual(result.before, result.after);
  assert.deepStrictEqual(result.error, "Invalid machine positions.");
});

test("older_imports_do_not_replace_previous_workout_or_recent_order", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {defaults,makeSet,migrate,merge,validate}=await import('/src/domain/store.ts'),{Persistence}=await import('/src/services/persistence.ts');
          const current=defaults(),incoming=defaults(),e=current.exercises.find(e=>e.name==='Seated Row');
          const make=(id,date,load)=>{const set=makeSet(e);Object.assign(set,{load,finished:true,duration:1000,
            reps:[{id:id+'rep',at:1000,duration:1000,source:'manual'}]});
            return {id,exerciseId:e.id,date:date+'T12:00:00Z',completedAt:date+'T12:05:00Z',sets:[set],difficulty:5}};
          current.sessions=[make('later','2026-12-19',50)];incoming.sessions=[make('earlier','2026-12-01',20)];
          const p=new Persistence();await p.open();await p.replace(validate(merge(migrate(current),migrate(incoming))));p.channel?.close();p.database.close();
        }`,
  );
  await self.page.goto(baseURL + "/#/history");
  await expect(self.page.locator(".session-row").first()).toContainText("Dec 19");
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Start Seated Row", exact: true }).click();
  await expect(self.page.locator(".previous-workout")).toContainText("Dec 19");
  await expect(self.page.locator(".previous-workout")).toContainText("50 kg");
  const result = await evaluateBrowser<string>(
    self.page,
    `async()=>{
          const {LocalCoach}=await import('/src/services/coach.ts');const d=await savedState();d.sessions.reverse();
          return (await new LocalCoach().ask('Review my progress',d)).message;
        }`,
  );
  assert.ok(contains(result, "reps at 50 kg"));
  assert.ok(contains(result, "No comparable earlier workout"));
});

test("older_queued_save_does_not_clear_a_newer_failed_save", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await waitForSaved(
    self.page,
    "async()=> {const s=(await savedState()).sessions[0];return s?.nextExercise?.status && s.nextExercise.status !== 'pending'}",
  );
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {Persistence}=await import('/src/services/persistence.ts'),write=Persistence.prototype.write;
          window.restoreAuditStorage=()=>{Persistence.prototype.write=write};let calls=0;
          Persistence.prototype.write=function(...args){
            if(++calls===1)return new Promise(resolve=>{window.releaseOlderSave=resolve});
            return Promise.reject(new Error('Newer save failed'));
          };
        }`,
  );
  await self.page.getByRole("button", { name: "Edit set", exact: false }).click();
  await self.page.getByLabel("Actual load (kg)", { exact: true }).fill("50");
  await self.page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await self.navigate("Settings");
  await self.page
    .getByRole("textbox", { name: "Training goals" })
    .fill("Preserve the newer failed save");
  await expect(self.page.locator("#storage-warning")).toContainText("Newer save failed");
  await evaluateBrowser<unknown>(self.page, "releaseOlderSave()");
  await expect(self.page.locator("#save-status")).toHaveText("Unsaved changes");
  await evaluateBrowser<unknown>(self.page, "restoreAuditStorage()");
  await self.page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await expect(self.page.locator("#save-status")).toHaveText("Saved on device");
  const saved = await self.state();
  assert.deepStrictEqual(required(required(saved.sessions[0]).sets[0]).load, 50);
  assert.deepStrictEqual(saved.settings.goals, "Preserve the newer failed save");
});

test("backup_reminder_threshold_and_export_clear", async ({ app: self, baseURL }, testInfo) => {
  assert.ok(baseURL);
  await evaluateBrowser<unknown>(
    self.page,
    `async()=>{
          const {defaults,makeSet}=await import('/src/domain/store.ts'),{Persistence}=await import('/src/services/persistence.ts');
          const d=defaults(),e=d.exercises[0],set=makeSet(e);
          Object.assign(set,{finished:true,duration:100000,reps:Array.from({length:100},(_,i)=>({
            id:'backup-rep-'+i,at:(i+1)*1000,duration:1000,source:'manual'}))});
          d.sessions=[{id:'backup-session',exerciseId:e.id,date:'2026-12-18T12:00:00Z',completedAt:'2026-12-18T12:05:00Z',sets:[set]}];
          const p=new Persistence();await p.open();await p.replace(d);p.channel?.close();p.database.close();
        }`,
  );
  await self.page.reload();
  await expect(self.page.locator(".backup-reminder")).toContainText("No backup exported yet");
  await self.page.locator(".backup-reminder").scrollIntoViewIfNeeded();
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/backup-reminder-" + self.browserName + ".png")),
  });
  const downloadInfoPromise = self.page.waitForEvent("download");
  await self.page.getByRole("button", { name: "Export backup", exact: true }).click();
  await downloadInfoPromise;
  await expect(self.page.locator(".backup-reminder")).toHaveCount(0);
  assert.deepStrictEqual((await self.state()).settings.backupReps, 100);
  await self.page.reload();
  await expect(self.page.locator(".backup-reminder")).toHaveCount(0);
});

test("import_preview_counts_duplicates_and_conflicts_and_backup_freshness", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  await self.navigate("Settings");
  const infoPromise = self.page.waitForEvent("download");
  await self.page.getByRole("button", { name: "Export complete backup", exact: true }).click();
  const info = await infoPromise;
  const backup = parseJSON(await readFile(await info.path(), "utf8"));
  await expect(self.page.locator("#backup-freshness")).toContainText("0 new recorded reps");
  await self.page.locator("#import-file").setInputFiles({
    name: "repeat.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(self.page.locator("#import-changes")).toContainText("29 skipped duplicates");
  await expect(self.page.locator("#import-changes")).toContainText("1 skipped duplicates");
  await self.page.getByRole("button", { name: "Close dialog", exact: true }).click();
  required(required(backup.sessions[0]).sets[0])["load"] = 50;
  await self.page.locator("#import-file").setInputFiles({
    name: "conflict.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(self.page.locator("#import-changes")).toContainText("1 copied conflicts");
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/import-preview-" + self.browserName + ".png")),
  });
  await self.page.getByRole("combobox", { name: "Import mode" }).selectOption("replace");
  await expect(self.page.locator("#import-changes")).toContainText(
    "Replace 29 current exercises and 1 workouts",
  );
});
