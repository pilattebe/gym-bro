import { defineConfig, devices } from "@playwright/test";
import assert from "node:assert/strict";

const devURL = "http://127.0.0.1:18765";
const previewURL = "http://127.0.0.1:18766";
const hardwareURL = "http://127.0.0.1:18767";
const phoneDevice = devices["iPhone 17 Pro"];
assert.ok(phoneDevice, "Playwright must provide the iPhone 17 Pro device profile");
const { defaultBrowserType: _browserType, ...phone } = phoneDevice;
const hardware = process.env["GYM_BRO_HARDWARE"] === "1";
const command = (tool: string, ...args: string[]) =>
  [
    JSON.stringify(process.execPath),
    "--permission",
    "--allow-fs-read=.",
    "--allow-fs-write=.tools",
    "--allow-fs-write=.tools/*",
    "--allow-child-process",
    "tools/run.ts",
    tool,
    ...args,
  ].join(" ");

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env["CI"]),
  retries: 0,
  workers: process.env["CI"] ? 2 : 4,
  reporter: "list",
  use: {
    ...phone,
    headless: true,
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "artifacts", testMatch: "build.spec.ts" },
    ...(["chromium", "webkit"] as const).map((browserName) => ({
      name: browserName,
      testMatch: "**/app/*.spec.ts",
      grepInvert: /@offline/,
      use: {
        browserName,
        baseURL: devURL,
        ...(browserName === "chromium" ? { launchOptions: { args: ["--mute-audio"] } } : {}),
      },
    })),
    ...(["chromium", "webkit"] as const).map((browserName) => ({
      name: `offline-${browserName}`,
      testMatch: /offline\.spec\.ts$/,
      grep: /@offline/,
      use: {
        browserName,
        baseURL: previewURL,
        ...(browserName === "chromium" ? { launchOptions: { args: ["--mute-audio"] } } : {}),
      },
    })),
    ...(hardware
      ? [
          {
            name: "hardware-chromium",
            testMatch: "model.spec.ts",
            grep: /@hardware/,
            timeout: 600_000,
            fullyParallel: false,
            workers: 1,
            use: { browserName: "chromium" as const, baseURL: hardwareURL },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: command("dev", "--port", "18765", "--strictPort"),
      url: devURL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `${command("bundle")} && ${command("preview", "--port", "18766", "--strictPort")}`,
      url: previewURL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    ...(hardware
      ? [
          {
            command: `${JSON.stringify(process.execPath)} --permission --allow-fs-read=. --allow-fs-write=.tools --allow-addons tests/fixtures/hardware-server.ts`,
            url: hardwareURL,
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
