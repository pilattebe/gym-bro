import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep } from "node:path";
import { required, test, waitForSaved } from "./fixtures/app.js";
import { evaluateBrowser } from "./fixtures/browser.js";

test("pwa_update_refreshes_a_warm_stylesheet_cache @offline", async ({ app }) => {
  const root = resolve("dist");
  const index = await readFile(resolve(root, "index.html"), "utf8");
  const stylesheet = required(index.match(/href=["']([^"']+\.css)["']/)?.[1]);
  const cssPath = new URL(stylesheet, "http://localhost/").pathname;
  const css = await readFile(resolve(root, `.${cssPath}`), "utf8");
  const worker = await readFile(resolve(root, "sw.js"), "utf8");
  assert.match(worker, /const CACHE\s*=\s*["'][^"']+["']/);
  let version = 1;
  const server = createServer((request, response) => {
    void (async () => {
      const path = new URL(required(request.url), "http://localhost").pathname;
      let body: Buffer;
      let type: string;
      let policy = "no-cache";
      if (path === "/" || path === "/index.html") {
        body = Buffer.from(
          `<!doctype html><link rel="stylesheet" href="${cssPath}"><body>Update test</body>`,
        );
        type = "text/html";
      } else if (path === cssPath) {
        body = Buffer.from(`${css}\nbody{--pwa-update-test:${version}}`);
        type = "text/css";
        policy = "public, max-age=3600";
      } else if (path === "/sw.js") {
        body = Buffer.from(
          worker.replace(
            /const CACHE\s*=\s*["'][^"']+["']/,
            `const CACHE = "gym-bro-shell-http-test-${version}"`,
          ),
        );
        type = "text/javascript";
      } else {
        const file = resolve(root, `.${path}`);
        if (!file.startsWith(root + sep)) {
          response.writeHead(403).end();
          return;
        }
        body = await readFile(file);
        type = path.endsWith(".js")
          ? "text/javascript"
          : path.endsWith(".json") || path.endsWith(".webmanifest")
            ? "application/json"
            : path.endsWith(".png")
              ? "image/png"
              : path.endsWith(".svg")
                ? "image/svg+xml"
                : "application/octet-stream";
      }
      response
        .writeHead(200, {
          "Content-Type": type,
          "Cache-Control": policy,
          "Content-Length": body.byteLength,
        })
        .end(body);
    })().catch(() => response.writeHead(404).end());
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = required(server.address());
  assert.ok(typeof address !== "string");
  const page = await app.context.newPage();
  try {
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForFunction(
      "getComputedStyle(document.body).getPropertyValue('--pwa-update-test').trim()==='1'",
    );
    await evaluateBrowser(
      page,
      "async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;}",
    );
    await page.waitForFunction("navigator.serviceWorker.controller!==null");
    version = 2;
    await evaluateBrowser(
      page,
      "async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();}",
    );
    await waitForSaved(
      page,
      "async()=>!!(await navigator.serviceWorker.getRegistration()).waiting",
    );
    await evaluateBrowser(
      page,
      "async()=>{const r=await navigator.serviceWorker.getRegistration();r.waiting.postMessage({kind:'activate-update'});}",
    );
    await waitForSaved(
      page,
      `async()=>{
      const r=await navigator.serviceWorker.getRegistration();
      return r.active?.state==='activated'&&!r.waiting&&!(await caches.keys()).includes('gym-bro-shell-http-test-1');
    }`,
    );
    await page.reload();
    await page.waitForFunction(
      "getComputedStyle(document.body).getPropertyValue('--pwa-update-test').trim()==='2'",
      undefined,
      { timeout: 5_000 },
    );
  } finally {
    await page.close();
    await new Promise<void>((resolveClose, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolveClose()));
    });
  }
});
