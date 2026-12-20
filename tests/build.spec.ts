import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertPublicOutput } from "../tools/build.ts";

test("production output contains only public assets and an offline shell", async () => {
  assertPublicOutput("dist");
  const files = await readdir("dist");
  expect(files).toEqual(
    expect.arrayContaining(["index.html", "manifest.webmanifest", "sw.js", "CNAME", "assets"]),
  );
  const html = await readFile("dist/index.html", "utf8");
  expect(html).toMatch(/src="\/assets\/[^"]+\.js"/);
  expect(html).not.toContain("/src/main.ts");
  expect(await readFile("dist/manifest.webmanifest", "utf8")).toBe(
    await readFile("public/manifest.webmanifest", "utf8"),
  );
  const worker = await readFile("dist/sw.js", "utf8");
  const shell = worker.match(/const SHELL = (\[[^\n]+\]);/);
  expect(shell).not.toBeNull();
  const paths: unknown = JSON.parse(shell![1]!);
  expect(Array.isArray(paths)).toBe(true);
  expect(paths).toContain("./index.html");
  for (const asset of paths as unknown[]) {
    expect(typeof asset).toBe("string");
    const file = asset === "./" ? "index.html" : String(asset).replace(/^\.\//, "");
    expect((await readFile(path.join("dist", file))).byteLength).toBeGreaterThan(0);
  }
  expect(worker).toContain('cache: "reload"');
});

test("building rejects and preserves unexpected private output", async () => {
  const directory = await mkdtemp(path.join(".tools", "tmp", "output-boundary-"));
  const privateFile = path.join(directory, "private-backup.json");
  try {
    await writeFile(privateFile, '{"private":true}');
    expect(() => assertPublicOutput(directory)).toThrow("Unexpected build output");
    expect(await readFile(privateFile, "utf8")).toBe('{"private":true}');
    expect(await readdir(directory)).toEqual(["private-backup.json"]);
  } finally {
    await rm(directory, { recursive: true });
  }
});
