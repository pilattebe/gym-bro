import assert from "node:assert/strict";
import {
  contains,
  expect,
  PHONE_VIEWPORTS,
  range,
  required,
  test,
  truthy,
} from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("overview_and_responsive", async ({ app: self, baseURL }, testInfo) => {
  assert.ok(baseURL);
  assert.deepStrictEqual((await self.state()).exercises.length, 29);
  assert.deepStrictEqual(
    await evaluateBrowser<unknown>(self.page, "window.permissionRequests || 0"),
    0,
  );
  assert.ok(
    !truthy(
      await evaluateBrowser<unknown>(
        self.page,
        "document.documentElement.scrollWidth > innerWidth",
      ),
    ),
  );
  for (const viewport of PHONE_VIEWPORTS) {
    await self.phoneViewport(...viewport);
    assert.ok(
      !truthy(
        await evaluateBrowser<unknown>(
          self.page,
          "document.documentElement.scrollWidth > innerWidth",
        ),
      ),
    );
  }
  await self.phoneViewport(...required(PHONE_VIEWPORTS[0]));
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/overview-" + self.browserName + ".png")),
    fullPage: true,
  });
});

test("live_controls_no_scroll_portrait_landscape", async ({ app: self, baseURL }, testInfo) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  for (const [width, height, top, bottom, side] of PHONE_VIEWPORTS) {
    await self.phoneViewport(width, height, top, bottom, side);
    for (const name of ["Rest", "Finish set", "Finish workout", "Increase load", "Decrease load"]) {
      const box = required(
        await self.page.getByRole("button", { name: name, exact: false }).boundingBox(),
      );
      assert.notEqual(box ?? null, null);
      assert.ok(box.y >= top);
      assert.ok(box.x >= side);
      assert.ok(box.x + box.width <= width - side);
      assert.ok(
        box.y + box.height <= height - bottom,
        `${name} exceeds the ${width}x${height} safe area: ${box.y + box.height} > ${height - bottom}`,
      );
      assert.ok(box.height >= 44);
    }
    assert.ok(
      !truthy(
        await evaluateBrowser<unknown>(
          self.page,
          "document.documentElement.scrollWidth > innerWidth",
        ),
      ),
    );
  }
  await self.phoneViewport(...required(PHONE_VIEWPORTS[0]));
  await self.page.screenshot({
    path: testInfo.outputPath(String("tests/live-" + self.browserName + ".png")),
    fullPage: true,
  });
});

test("manual_and_advice_controls_fit_mobile", async ({ app: self, baseURL }, testInfo) => {
  assert.ok(baseURL);
  await self.mockCoach();
  await self.start(60, true, 1, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish set", exact: false }).click();
  await expect(self.page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await expect(self.page.locator("#toast")).not.toBeVisible();
  await self.page.getByRole("button", { name: "Resume", exact: true }).click();
  for (const [width, height, top, bottom, side] of PHONE_VIEWPORTS) {
    await self.phoneViewport(width, height, top, bottom, side);
    for (const name of [
      "UP",
      "Rest",
      "Finish set",
      "Finish workout",
      "Accept",
      "Decline",
      "Voice yes / no",
    ]) {
      const box = required(
        await self.page.getByRole("button", { name: name, exact: false }).boundingBox(),
      );
      assert.ok(box.y >= top);
      assert.ok(box.x >= side);
      assert.ok(box.x + box.width <= width - side);
      assert.ok(
        box.y + box.height <= height - bottom,
        `${name} exceeds the ${width}x${height} safe area: ${box.y + box.height} > ${height - bottom}`,
      );
      assert.ok(box.height >= 44);
    }
    assert.ok(
      !truthy(
        await evaluateBrowser<unknown>(
          self.page,
          "document.documentElement.scrollWidth > innerWidth",
        ),
      ),
    );
    if (width === 756) {
      await self.page.screenshot({
        path: testInfo.outputPath(
          String("tests/live-advice-landscape-" + self.browserName + ".png"),
        ),
      });
    }
  }
});

test("finish_dialog_actions_align_and_fit_mobile_safe_areas", async ({
  app: self,
  baseURL,
}, testInfo) => {
  assert.ok(baseURL);
  await self.start(60, true, 10, true);
  await self.manualRep();
  await self.page.getByRole("button", { name: "Finish workout", exact: true }).click();
  const form = self.page.locator("#finish-workout-form");
  for (const viewport of PHONE_VIEWPORTS) {
    const [width, height, top, bottom, side] = viewport;
    await self.phoneViewport(...viewport);
    await form.locator(".dialog-actions").scrollIntoViewIfNeeded();
    const cancel = required(
      await form.getByRole("button", { name: "Cancel", exact: true }).boundingBox(),
    );
    const finish = required(
      await form.getByRole("button", { name: "Finish workout", exact: true }).boundingBox(),
    );
    const discard = required(
      await form.getByRole("button", { name: "Discard workout", exact: true }).boundingBox(),
    );
    const actions = required(await form.locator(".dialog-actions").boundingBox());
    assert.ok(Math.abs(cancel.y - finish.y) <= 1);
    assert.ok(Math.abs(cancel.width - finish.width) <= 1);
    assert.ok(Math.abs(cancel.height - finish.height) <= 1);
    assert.ok(Math.abs(discard.width - actions.width) <= 1);
    for (const box of [cancel, finish, discard]) {
      assert.ok(box.height >= 44);
      assert.ok(box.x >= side);
      assert.ok(box.x + box.width <= width - side + 1);
      assert.ok(box.y >= top);
      assert.ok(box.y + box.height <= height - bottom + 1);
    }
    assert.ok(
      truthy(
        await self.page
          .locator("dialog")
          .evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
      ),
    );
  }
  await self.phoneViewport(...required(PHONE_VIEWPORTS[0]));
  await self.page.locator("dialog").screenshot({
    path: testInfo.outputPath(String("tests/finish-dialog-" + self.browserName + ".png")),
  });
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.notEqual((await self.state()).active ?? null, null);
  await self.finish();
  for (const viewport of PHONE_VIEWPORTS) {
    const [width, height, top, bottom, side] = viewport;
    await self.phoneViewport(...viewport);
    const buttons = self.page.locator("dialog .next-exercise > .button");
    assert.deepStrictEqual(await buttons.count(), 2);
    await buttons.last().scrollIntoViewIfNeeded();
    const [first, last] = await (async () => {
      const __collected = [];
      for (const i of range(2)) {
        __collected.push(required(await buttons.nth(i).boundingBox()));
      }
      return __collected;
    })();
    assert.ok(Math.abs(required(first).x - required(last).x) <= 1);
    assert.ok(Math.abs(required(first).width - required(last).width) <= 1);
    for (const box of [first, last]) {
      assert.ok(required(box).height >= 44);
      assert.ok(required(box).x >= side);
      assert.ok(required(box).x + required(box).width <= width - side + 1);
      assert.ok(required(box).y >= top);
      assert.ok(required(box).y + required(box).height <= height - bottom + 1);
    }
    assert.ok(
      truthy(
        await self.page
          .locator("dialog")
          .evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
      ),
    );
  }
});

test("mobile_editor_actions_and_long_dialog_titles_do_not_overflow", async ({
  app: self,
  baseURL,
}) => {
  assert.ok(baseURL);
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  for (const viewport of PHONE_VIEWPORTS) {
    await self.phoneViewport(...viewport);
    await self.page.locator("dialog .dialog-actions").scrollIntoViewIfNeeded();
    const archive = required(
      await self.page.getByRole("button", { name: "Archive exercise", exact: true }).boundingBox(),
    );
    const save = required(
      await self.page.getByRole("button", { name: "Save exercise", exact: true }).boundingBox(),
    );
    assert.ok(Math.abs(archive.x - save.x) <= 1);
    assert.ok(Math.abs(archive.width - save.width) <= 1);
    assert.ok(archive.height >= 44);
    assert.ok(save.height >= 44);
  }
  const name = "X".repeat(100);
  await self.page.getByLabel("Exercise name", { exact: true }).fill(name);
  await self.page.getByRole("button", { name: "Save exercise", exact: true }).click();
  await self.state();
  await self.navigate("Overview");
  await self.page.getByRole("button", { name: "Start a workout", exact: true }).click();
  await self.page.getByRole("button", { name: "Choose a single exercise", exact: true }).click();
  await self.page.getByRole("button", { name: "Start " + name, exact: true }).click();
  for (const viewport of PHONE_VIEWPORTS) {
    const [width, _height, _top, _bottom, side] = viewport;
    await self.phoneViewport(...viewport);
    await self.page.locator(".dialog-heading").scrollIntoViewIfNeeded();
    const close = required(
      await self.page.getByRole("button", { name: "Close dialog", exact: true }).boundingBox(),
    );
    assert.ok(close.width >= 44);
    assert.ok(close.x >= side);
    assert.ok(close.x + close.width <= width - side + 1);
    assert.ok(
      truthy(
        await self.page
          .locator("dialog")
          .evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
      ),
    );
  }
  assert.equal((await self.state()).active ?? null, null);
});

test("mobile_text_fields_do_not_trigger_small_font_zoom", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  async function checkFields() {
    const fields = self.page.locator(
      "#main input:not([type=checkbox]):not([type=range]):not([type=file]), #main textarea, #main select, dialog[open] input:not([type=checkbox]), dialog[open] textarea, dialog[open] select",
    );
    assert.ok((await fields.count()) > 0);
    for (const field of await fields.all()) {
      assert.ok(
        (await field.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))) >= 16,
      );
      await field.focus();
      assert.ok(
        !truthy(
          await evaluateBrowser<unknown>(
            self.page,
            "document.documentElement.scrollWidth > innerWidth",
          ),
        ),
      );
    }
  }
  await self.navigate("Settings");
  await checkFields();
  await self.navigate("Coach");
  await checkFields();
  await self.navigate("Exercises");
  await self.page.getByRole("button", { name: "Edit Seated Row", exact: true }).click();
  await checkFields();
  await self.page.getByRole("button", { name: "Close dialog" }).click();
  const viewport = await self.page.locator('meta[name="viewport"]').getAttribute("content");
  assert.ok(!contains(viewport, "user-scalable=no"));
  assert.ok(!contains(viewport, "maximum-scale=1"));
});
