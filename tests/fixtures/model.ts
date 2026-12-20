import { test as base, chromium, devices } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import type { CoachResult, NumericSuggestion } from "../../src/domain/model.js";
import { AppHarness, required, SILENT_AUDIO_INIT } from "./app.js";
import { evaluateBrowser } from "./browser.js";
import { MODEL_HISTORY } from "./model-history.js";

export {
  contains,
  expect,
  field,
  KEY,
  parseJSON,
  PHONE_VIEWPORTS,
  range,
  required,
  round,
  SENSOR_INIT,
  SILENT_AUDIO_INIT,
  truthy,
  waitForSaved,
} from "./app.js";

interface AdviceResult {
  output: CoachResult & { suggestions: NumericSuggestion[] };
  load: number;
  increment: number;
  exerciseId: string;
}

class ModelHarness extends AppHarness {
  readonly requests: [string, string][] = [];
  async advice(kind: string): Promise<AdviceResult> {
    const result = await evaluateBrowser<AdviceResult, string>(
      this.page,
      `async kind => {
      const f=await fakeHistory(kind);
      const output=await realCoach.afterSet(f.data,f.session.id,f.set.id);
      return {output,load:f.e.load,increment:f.e.increment,exerciseId:f.e.id};
    }`,
      kind,
    );
    console.log(kind, result.output);
    return result;
  }
}

export const test = base.extend<{ app: ModelHarness }>({
  app: async ({ browser, baseURL }, use, testInfo) => {
    assert.equal(process.env["GYM_BRO_HARDWARE"], "1", "Opt in with GYM_BRO_HARDWARE=1");
    const { defaultBrowserType: _defaultBrowserType, ...phone } = required(
      devices["iPhone 17 Pro"],
    );
    const profile = testInfo.outputPath("hardware-profile");
    await mkdir(profile, { recursive: true });
    const context = await chromium.launchPersistentContext(profile, {
      ...phone,
      headless: true,
      reducedMotion: "reduce",
      args: ["--enable-unsafe-webgpu", "--use-angle=metal", "--mute-audio"],
    });
    for (const page of context.pages()) await page.close();
    await context.addInitScript(SILENT_AUDIO_INIT);
    await context.addInitScript(`
      window.realGPU=navigator.gpu;
      if(!location.hash.includes('auto-coach'))Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true});
    `);
    const page = await context.newPage();
    const app = new ModelHarness(page, context, browser, "chromium");
    page.on("request", (request) => app.requests.push([request.method(), request.url()]));
    page.on("pageerror", (error) => app.errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") console.error("MODEL:", message.text());
    });
    try {
      await page.goto(required(baseURL));
      await page.waitForFunction(
        "document.querySelector('#save-status')?.textContent === 'Saved on device'",
      );
      await evaluateBrowser(page, "navigator.serviceWorker.ready");
      await evaluateBrowser(
        page,
        `async () => {
        for(const registration of await navigator.serviceWorker.getRegistrations())await registration.unregister();
        for(const key of await caches.keys())if(key.startsWith('gym-bro-shell-'))await caches.delete(key);
      }`,
      );
      await page.reload();
      await page.waitForFunction(
        "document.querySelector('#save-status')?.textContent === 'Saved on device'",
      );
      await evaluateBrowser(
        page,
        `async () => {
        const {Persistence}=await import('/src/services/persistence.ts'),{defaults}=await import('/src/domain/store.ts');
        const storage=new Persistence();await storage.open();await storage.replace(defaults());
        storage.channel?.close();storage.database.close();
      }`,
      );
      await evaluateBrowser(page, "navigator.serviceWorker.ready");
      await page.reload();
      await page.waitForFunction("navigator.serviceWorker.controller !== null");
      await evaluateBrowser(
        page,
        "Object.defineProperty(navigator,'gpu',{value:realGPU,configurable:true})",
      );
      const gpu = await evaluateBrowser<{
        vendor: string;
        description: string;
        features: string[];
      }>(
        page,
        `async () => {
        const adapter=await navigator.gpu.requestAdapter();
        if(!adapter)throw new Error('Real-model tests require a hardware WebGPU adapter');
        return {vendor:adapter.info.vendor,description:adapter.info.description,features:[...adapter.features]};
      }`,
      );
      console.log("Physical GPU:", gpu);
      assert.ok(
        !gpu.description.toLowerCase().includes("swiftshader") &&
          gpu.vendor.toLowerCase() !== "google",
        "Real-model tests require a hardware GPU, not software rendering",
      );
      await evaluateBrowser(page, MODEL_HISTORY);
      await evaluateBrowser(
        page,
        `async () => {
        const {LocalCoach}=await import('/src/services/coach.ts');
        window.realCoach=new LocalCoach();
        await realCoach.enable(progress=>console.log(progress.text));
      }`,
      );
      console.log("Loaded real model:", await evaluateBrowser(page, "realCoach.model"));
      await use(app);
      assert.deepEqual(app.errors, [], "Uncaught hardware browser errors");
    } finally {
      await context.setOffline(false);
      if (!page.isClosed()) {
        await evaluateBrowser(
          page,
          `async () => {
          if(window.realCoach?.engine)await realCoach.engine.unload();
          window.realCoach?.worker?.terminate();
        }`,
        );
      }
      await context.close();
    }
  },
});
