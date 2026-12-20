import { evaluateBrowser } from "../fixtures/browser.js";
import assert from "node:assert/strict";
import { contains, expect, required, SENSOR_INIT, test, truthy } from "../fixtures/app.js";

test("exercise_crud_persistence", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Add exercise", exact: true }).click();
  await self.page.getByLabel("Exercise name", { exact: true }).fill("Incline press");
  await self.page.getByLabel("Starting load (kg)", { exact: true }).fill("25");
  await self.page.getByText("Advanced settings", { exact: true }).click();
  await self.page.getByLabel("Exercise-specific coach instructions").fill("Keep cues brief.");
  await self.page.getByRole("button", { name: "Save exercise" }).click();
  assert.deepStrictEqual(
    required((await self.state()).exercises.at(-1)).instructions,
    "Keep cues brief.",
  );
  await self.page.reload();
  await self.navigate("Exercises");
  await expect(
    self.page.locator(".library-row").filter({ hasText: "Incline press" }),
  ).toBeVisible();
  await self.page.getByRole("button", { name: "Edit Incline press" }).click();
  await self.page.getByLabel("Exercise name", { exact: true }).fill("Incline chest press");
  await self.page.getByRole("button", { name: "Save exercise" }).click();
  await self.page.getByRole("button", { name: "Edit Incline chest press" }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await expect(self.page.locator("dialog")).toContainText("All workout history");
  await self.page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.deepStrictEqual((await self.state()).exercises.length, 30);
  await self.page.getByRole("button", { name: "Edit Incline chest press" }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archived exercises", exact: true }).click();
  await self.page.getByRole("button", { name: "Edit Incline chest press" }).click();
  await self.page.getByRole("button", { name: "Permanently delete", exact: true }).click();
  await self.page.getByRole("button", { name: "Permanently delete", exact: true }).click();
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
});

test("every_catalog_edit_and_setup_button", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  const items = (await self.state()).exercises;
  assert.deepStrictEqual(items.length, 29);
  for (const e of items) {
    await self.page.getByRole("button", { name: "Edit " + e.name, exact: true }).click();
    assert.ok(
      truthy(
        await self.page
          .locator("#exercise-form")
          .evaluate((form) => form instanceof HTMLFormElement && form.checkValidity()),
      ),
      e.name,
    );
    await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
    await self.page.getByRole("button", { name: "Start " + e.name, exact: true }).click();
    assert.ok(
      truthy(
        await self.page
          .locator("#setup-form")
          .evaluate((form) => form instanceof HTMLFormElement && form.checkValidity()),
      ),
      e.name,
    );
    await expect(self.page.getByLabel("Target sets", { exact: true })).toHaveValue("5");
    await self.page.getByRole("button", { name: "Close dialog" }).click();
  }
  await self.page.getByLabel("Find an exercise").fill("curl");
  assert.deepStrictEqual(await self.page.locator(".library-row").count(), 3);
  await self.page.getByLabel("Muscle group").selectOption("Legs & Glutes");
  assert.deepStrictEqual(await self.page.locator(".library-row").count(), 2);
  await self.page.getByRole("button", { name: "Clear filters", exact: true }).click();
  assert.deepStrictEqual(await self.page.locator(".library-row").count(), 29);
  await self.navigate("Overview");
  await self.page.getByRole("button", { name: "Start a workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Choose a single exercise", exact: true }).click();
  await self.page.getByLabel("Find an exercise").fill("traction");
  assert.deepStrictEqual(await self.page.locator("dialog .library-row").count(), 1);
  await self.page.getByRole("button", { name: "Close dialog" }).click();
});

test("local_training_dates_and_browser_navigation", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const result = await evaluateBrowser<{
    date: unknown;
    expected: unknown;
  }>(
    self.page,
    `async()=>{
          const {defaults,migrate,localDate,makeSet}=await import('/src/domain/store.ts');
          const d=defaults(),set=makeSet(d.exercises[0]);
          Object.assign(set,{duration:1000,finished:true,reps:[{id:'date-rep',at:1000,duration:1000,source:'manual'}]});
          d.sessions=[{id:'date-session',exerciseId:d.exercises[0].id,date:'2026-12-18T23:30:00.000Z',completedAt:'2026-12-18T23:35:00.000Z',sets:[set]}];
          migrate(d);return {date:d.sessions[0].trainingDate,expected:localDate(d.sessions[0].date)};
        }`,
  );
  assert.deepStrictEqual(result.date, result.expected);
  await self.navigate("Exercises");
  await self.navigate("Settings");
  await self.page.goBack();
  await expect(self.page.getByRole("heading", { name: "Exercise library" })).toBeVisible();
  await expect(self.page.locator("#main h1")).toBeFocused();
  await self.page.goForward();
  await expect(self.page.getByRole("heading", { name: "Preferences" })).toBeVisible();
  await self.page.goto(baseURL + "/#/history?date=2026-12-19");
  await expect(self.page.getByLabel("Date", { exact: true })).toHaveValue("2026-12-19");
  await self.page.reload();
  await expect(self.page.getByLabel("Date", { exact: true })).toHaveValue("2026-12-19");
});

test("archive_restore_preserves_notes_history_and_conversation", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.finish();
  const original = (await self.state()).sessions;
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByText("Advanced settings", { exact: true }).click();
  await self.page.getByLabel("Machine notes", { exact: true }).fill("Handle in position 3");
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/machine-editor-" + self.browserName + ".png")),
  });
  await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
  await self.navigate("Coach");
  await self.page.getByRole("button", { name: "Review my progress", exact: true }).click();
  await expect(self.page.locator(".messages")).toContainText("1 sets");
  assert.ok(required(await self.page.locator(".coach-content").boundingBox()).height >= 80);
  const conversation = (await self.state()).conversation;
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/coach-" + self.browserName + ".png")),
  });
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archive exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Archived exercises", exact: true }).click();
  await self.page.getByRole("button", { name: "Restore", exact: true }).click();
  const restored = await self.state();
  assert.deepStrictEqual(restored.sessions, original);
  assert.deepStrictEqual(restored.conversation, conversation);
  const e = required(
    (
      await (async () => {
        const __collected = [];
        for (const e of restored.exercises) {
          if (e.name === "Seated Row") {
            __collected.push(e);
          }
        }
        return __collected;
      })()
    )[0],
  );
  assert.ok(!truthy(e.archived));
  assert.deepStrictEqual(e.notes, "Handle in position 3");
});

test("brussels_date_filter_deep_links_and_previous_actual_results", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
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
  const context = await self.newContext({ ...phone, timezoneId: "Europe/Brussels" });
  await context.addInitScript(SENSOR_INIT);
  const page = await context.newPage();
  try {
    await page.goto(baseURL);
    await expect(page.getByRole("heading", { name: "Ready to train?" })).toBeVisible();
    await page.waitForFunction(
      "document.querySelector('#save-status')?.textContent === 'Saved on device'",
    );
    await evaluateBrowser<unknown>(
      page,
      `async()=>{
              const {Persistence}=await import('/src/services/persistence.ts'),{defaults,makeSet,migrate,validate}=await import('/src/domain/store.ts');
              const d=defaults(),e=d.exercises.find(e=>e.name==='Seated Row'),set=makeSet(e);
              set.finished=true;set.load=35;set.duration=1000;set.reps=[{id:'date-rep',at:1000,duration:1000,source:'manual',load:35,positions:[]}];
              d.sessions=[{id:'date-session',exerciseId:e.id,targetSets:5,date:'2026-12-18T23:30:00Z',completedAt:'2026-12-18T23:35:00Z',sets:[set],difficulty:5}];
              const p=new Persistence();await p.open();await p.replace(validate(migrate(d)));p.channel?.close();p.database.close();
            }`,
    );
    await page.goto(baseURL + "/#/history?date=2026-12-19&session=date-session");
    await expect(page.locator(".session-dialog")).toContainText("December 19");
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    await expect(page.locator(".session-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    assert.deepStrictEqual(await evaluateBrowser<unknown>(page, "location.hash"), "#/history");
    await page.goto(baseURL + "/#/home?setup=matrix-seated-row");
    await expect(page.locator("#setup-form")).toContainText("35 kg");
    assert.ok(
      !truthy(
        await page
          .locator("#setup-form details")
          .evaluate((details) => details instanceof HTMLDetailsElement && details.open),
      ),
    );
    await page.screenshot({
      path: testInfo.outputPath(String("tests/setup-" + self.browserName + ".png")),
      fullPage: true,
    });
    assert.deepStrictEqual(
      await evaluateBrowser<unknown>(
        page,
        "async()=> (await savedState()).sessions[0].trainingDate",
      ),
      "2026-12-19",
    );
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    await page.waitForFunction("!location.hash.includes('setup=')");
    await page.reload();
    await expect(page.locator("dialog")).not.toBeVisible();
  } finally {
    await context.close();
  }
});

test("setup_back_forward_and_machine_reminders", async ({ app: self, baseURL }, testInfo) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await self.page.getByText("Advanced settings", { exact: true }).click();
  await self.page.getByLabel("Machine notes", { exact: true }).fill(`Grip flat.
Check the handle.`);
  await self.page.getByLabel("Position", { exact: true }).fill("3");
  await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Start Seated Row", exact: true }).click();
  await expect(self.page.locator(".machine-reminders")).toContainText("Seat: 3");
  await expect(self.page.locator(".machine-reminders")).toContainText("Grip flat.");
  assert.ok(
    contains(await evaluateBrowser<unknown>(self.page, "location.hash"), "setup=matrix-seated-row"),
  );
  await self.page.goBack();
  await expect(self.page.locator("dialog")).not.toBeVisible();
  await expect(self.page.getByRole("heading", { name: "Exercise library" })).toBeVisible();
  await self.page.goForward();
  await expect(self.page.locator("#setup-form")).toBeVisible();
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/setup-reminders-" + self.browserName + ".png")),
  });
});
