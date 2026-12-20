import type { Browser, BrowserContext, BrowserContextOptions, Page } from "@playwright/test";
import { test as base, devices, expect } from "@playwright/test";
import assert from "node:assert/strict";
import type { AppData } from "../../src/domain/model.js";
import { evaluateBrowser } from "./browser.js";
import { KEY, PHONE_VIEWPORTS, SENSOR_INIT, SILENT_AUDIO_INIT } from "./sensors.js";

export { expect, KEY, PHONE_VIEWPORTS, SENSOR_INIT, SILENT_AUDIO_INIT };

export function required<T>(value: T | null | undefined): T {
  assert.ok(value !== null && value !== undefined, "Expected a recorded value");
  return value;
}

type Field<T, K extends PropertyKey> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : undefined
  : never;

export function field<T, K extends PropertyKey>(value: T | null | undefined, key: K): Field<T, K> {
  return (required(value) as Record<PropertyKey, unknown>)[key] as Field<T, K>;
}

export function parseJSON<T = AppData>(value: string | Uint8Array): T {
  return JSON.parse(typeof value === "string" ? value : Buffer.from(value).toString("utf8")) as T;
}

export function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value !== null && typeof value === "object") return Object.keys(value).length > 0;
  return Boolean(value);
}

export function contains(container: unknown, value: unknown): boolean {
  if (typeof container === "string") return container.includes(String(value));
  if (Array.isArray(container)) return container.includes(value);
  return container !== null && typeof container === "object" && String(value) in container;
}

export function range(start: number, end?: number): number[] {
  const from = end === undefined ? 0 : start;
  const to = end ?? start;
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
}

export function round(value: number, digits = 0): number {
  return Math.round(value * 10 ** digits) / 10 ** digits;
}

export async function waitForSaved(
  page: Page,
  predicate: string,
  options: { timeout?: number } = {},
): Promise<void> {
  await expect
    .poll(() => evaluateBrowser<boolean>(page, predicate), {
      timeout: options.timeout ?? 30_000,
      intervals: [100],
      message: `Saved state did not satisfy ${predicate}`,
    })
    .toBeTruthy();
}

export class AppHarness {
  readonly errors: string[] = [];
  readonly playwright = { devices };
  private readonly additionalContexts: BrowserContext[] = [];
  readonly page: Page;
  readonly context: BrowserContext;
  readonly browser: Browser;
  readonly browserName: string;

  constructor(page: Page, context: BrowserContext, browser: Browser, browserName: string) {
    this.page = page;
    this.context = context;
    this.browser = browser;
    this.browserName = browserName;
  }

  async newContext(options: BrowserContextOptions = {}): Promise<BrowserContext> {
    const context = await this.browser.newContext(options);
    this.additionalContexts.push(context);
    return context;
  }

  async initialize(baseURL: string): Promise<void> {
    await this.context.addInitScript(SENSOR_INIT);
    this.page.on("pageerror", (error) => this.errors.push(String(error)));
    await this.page.goto(baseURL);
    await expect(this.page.getByRole("heading", { name: "Ready to train?" })).toBeVisible();
  }

  async dispose(): Promise<void> {
    for (const context of this.additionalContexts) await context.close();
    assert.deepEqual(this.errors, [], "Uncaught browser errors");
  }

  async state(): Promise<AppData> {
    await this.page.waitForFunction(
      "document.querySelector('#save-status')?.textContent !== 'Saving…'",
    );
    return required(await evaluateBrowser<AppData | null>(this.page, "savedState()"));
  }

  async navigate(name: string): Promise<void> {
    if (await this.page.locator("dialog[open]").count()) {
      await this.page.getByRole("button", { name: "Close dialog", exact: true }).click();
      await this.page.waitForFunction(
        "!location.hash.includes('session=') && !location.hash.includes('setup=')",
      );
    }
    await this.page
      .locator(".mobile-nav")
      .getByRole("button", { name: name === "Overview" ? "Sessions" : name, exact: true })
      .click();
  }

  async phoneViewport(
    width: number,
    height: number,
    top: number,
    bottom: number,
    side: number,
  ): Promise<void> {
    await this.page.setViewportSize({ width, height });
    await this.page.evaluate(
      (insets) => {
        for (const [edge, value] of Object.entries(insets)) {
          document.documentElement.style.setProperty(`--safe-${edge}`, `${value}px`);
        }
        scrollTo(0, 0);
      },
      { top, bottom, left: side, right: side },
    );
  }

  async start(rest = 60, manual = false, target = 10, settled = true): Promise<void> {
    await this.page.getByRole("button", { name: "Start a workout", exact: true }).click();
    await this.page.getByRole("button", { name: "Choose a single exercise", exact: true }).click();
    await this.page
      .locator("dialog")
      .getByRole("button", { name: "Start Seated Row", exact: true })
      .click();
    await this.page.getByText("Advanced settings", { exact: true }).click();
    await this.page.getByLabel("Rest (seconds)", { exact: true }).fill(String(rest));
    await this.page.getByLabel("Target reps", { exact: true }).fill(String(target));
    if (manual) await this.page.getByLabel("Rep input mode").selectOption("manual");
    await this.page.getByRole("button", { name: "Start workout", exact: true }).click();
    await expect(this.page.locator("#live-status")).toContainText(
      manual ? "Manual" : "Waiting for motion",
    );
    if (!manual && settled) await evaluateBrowser(this.page, "settle()");
  }

  async finish(): Promise<void> {
    await this.page.getByRole("button", { name: "Finish workout", exact: true }).click();
    await this.page.getByLabel("How difficult was it?").selectOption("5");
    await this.page
      .locator("dialog")
      .getByRole("button", { name: "Finish workout", exact: true })
      .click();
    await expect(this.page.locator(".session-dialog")).toBeVisible();
  }

  async manualRep(): Promise<void> {
    await this.page.getByRole("button", { name: "UP", exact: true }).click();
    await this.page.getByRole("button", { name: "DOWN", exact: true }).click();
  }

  async mockCoach(): Promise<void> {
    await evaluateBrowser(
      this.page,
      `async () => {
      const {LocalCoach}=await import('/src/services/coach.ts');
      Object.defineProperty(navigator,'gpu',{value:{},configurable:true});
      window.setCalls=[];
      LocalCoach.prototype.enable=async function(){this.engine={};};
      LocalCoach.prototype.clear=async function(){this.engine=null;window.modelRemoved=true;};
      LocalCoach.prototype.afterSet=async function(data,sid,setid){
        setCalls.push(setid);this.busy=true;await new Promise(r=>setTimeout(r,100));this.busy=false;
        const s=data.sessions.find(s=>s.id===sid),set=s.sets.find(s=>s.id===setid),e=data.exercises.find(e=>e.id===s.exerciseId);
        return {message:'Recorded target reached. Consider one machine increment.',suggestions:[
          {type:'load',exerciseId:e.id,value:Math.round((set.load+e.increment)*100)/100,reason:'Recorded target reached.'}]};
      };
    }`,
    );
    await this.navigate("Coach");
    await this.navigate("Overview");
  }
}

export const test = base.extend<{ app: AppHarness }>({
  app: async ({ page, context, browser, browserName, baseURL }, use) => {
    const app = new AppHarness(page, context, browser, browserName);
    await app.initialize(required(baseURL));
    try {
      await use(app);
    } finally {
      await app.dispose();
    }
  },
});
