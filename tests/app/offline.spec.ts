import assert from "node:assert/strict";
import { expect, test, truthy, waitForSaved } from "../fixtures/app.js";
import { evaluateBrowser } from "../fixtures/browser.js";

test("offline_shell_and_no_app_uploads @offline", async ({ app: self, baseURL }) => {
  assert.ok(baseURL);
  const outgoing = [] as [string, string][];
  self.page.on("request", (request) => outgoing.push([request.method(), request.url()]));
  await evaluateBrowser<unknown>(self.page, "navigator.serviceWorker.ready");
  await self.page.reload();
  await self.page.waitForFunction("navigator.serviceWorker.controller !== null");
  await self.context.setOffline(true);
  await self.page.reload();
  await expect(self.page.getByRole("heading", { name: "Ready to train?" })).toBeVisible();
  await self.navigate("Exercises");
  await expect(self.page.getByRole("heading", { name: "Exercise library" })).toBeVisible();
  assert.ok(
    truthy(
      (
        await (async () => {
          const __collected = [];
          for (const [method, url] of outgoing) {
            __collected.push(method === "GET" && url.startsWith(baseURL));
          }
          return __collected;
        })()
      ).every(truthy),
    ),
  );
  await self.context.setOffline(false);
});
test("queued sessions survive a production offline reload @offline", async ({ app }) => {
  await app.page.reload();
  await app.page.waitForFunction("navigator.serviceWorker.controller !== null");
  await app.page.getByRole("button", { name: "Plan a session", exact: true }).click();
  await app.page.getByLabel("Session name").fill("Offline visit");
  await app.page.getByRole("button", { name: "Queue session", exact: true }).click();
  await waitForSaved(
    app.page,
    "async()=> (await savedState()).gymSessions.some(g=>g.name==='Offline visit')",
  );
  await app.context.setOffline(true);
  await app.page.reload();
  await expect(app.page.locator(".gym-session")).toContainText("Offline visit");
  await app.page.getByRole("button", { name: "Start session", exact: true }).click();
  assert.equal((await app.state()).gymSessions[0]?.state, "active");
  await app.context.setOffline(false);
});
