import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

if (!/^v24\./.test(process.version)) {
  throw new Error(`Use the Node 24 release pinned in .node-version, not ${process.version}.`);
}
if (!process.permission) {
  throw new Error("Start repository scripts with node --permission.");
}

const root = process.cwd();
const temporary = path.join(root, ".tools", "tmp");
mkdirSync(temporary, { recursive: true });

interface Tool {
  entry: string;
  args: string[];
  writes?: string[];
  reads?: string[];
  children?: boolean;
  workers?: boolean;
  addons?: boolean;
}

const browserCaches = [
  path.join(homedir(), "Library", "Caches", "ms-playwright"),
  path.join(homedir(), ".cache", "ms-playwright"),
];
const platformReads =
  process.platform === "linux"
    ? ["/proc/version", "/proc/sys/fs/binfmt_misc/WSLInterop", "/run/WSL"]
    : [];

const tools: Record<string, Tool> = {
  typecheck: { entry: "typescript/bin/tsc", args: ["--noEmit"] },
  lint: {
    entry: "eslint/bin/eslint.js",
    args: [".", "--config", "eslint.config.js", "--max-warnings", "0"],
  },
  format: { entry: "prettier/bin/prettier.cjs", args: ["--write", "."], writes: ["."] },
  "format:check": { entry: "prettier/bin/prettier.cjs", args: ["--check", "."] },
  bundle: {
    entry: "vite/bin/vite.js",
    args: ["build"],
    reads: platformReads,
    writes: ["dist", "node_modules/.vite-temp"],
    addons: true,
    workers: true,
  },
  dev: {
    entry: "vite/bin/vite.js",
    args: ["--host", "127.0.0.1"],
    reads: platformReads,
    writes: ["node_modules/.vite", "node_modules/.vite-temp"],
    addons: true,
    workers: true,
  },
  preview: {
    entry: "vite/bin/vite.js",
    args: ["preview", "--host", "127.0.0.1"],
    reads: platformReads,
    writes: ["node_modules/.vite-temp"],
    addons: true,
  },
  test: {
    entry: "@playwright/test/cli.js",
    args: ["test"],
    writes: [
      "test-results",
      "playwright-report",
      ".tools",
      "dist",
      "node_modules/.vite",
      "node_modules/.vite-temp",
    ],
    reads: browserCaches,
    children: true,
    workers: true,
    addons: true,
  },
  "browser-install": {
    entry: "@playwright/test/cli.js",
    args: ["install"],
    writes: browserCaches,
    reads: [...browserCaches, ...(process.platform === "linux" ? ["/etc/os-release"] : [])],
    children: true,
    addons: true,
  },
};
const sequences: Record<string, string[]> = {
  build: ["typecheck", "bundle"],
  check: ["typecheck", "lint", "format:check", "bundle", "test"],
  "serve-production": ["bundle", "preview"],
};

function directoryPermissions(access: "read" | "write", directory: string): string[] {
  const resolved = path.resolve(root, directory);
  // Nonexistent directories do not receive Node's implicit recursive grant.
  return [`--allow-fs-${access}=${resolved}`, `--allow-fs-${access}=${resolved}${path.sep}*`];
}

function run(name: string, extra: string[]): Promise<number> {
  const tool = tools[name];
  if (!tool) throw new Error(`Unknown repository tool: ${name}`);
  const permissions = [
    "--permission",
    `--allow-fs-read=${root}`,
    `--allow-fs-read=${temporary}`,
    `--allow-fs-write=${temporary}`,
    ...(tool.reads ?? []).flatMap((directory) => directoryPermissions("read", directory)),
    ...(tool.writes ?? []).flatMap((directory) => directoryPermissions("write", directory)),
    ...(tool.addons ? ["--allow-addons"] : []),
    ...(tool.workers ? ["--allow-worker"] : []),
    ...(tool.children ? ["--allow-child-process"] : []),
  ];
  const child = spawn(
    process.execPath,
    [...permissions, path.join(root, "node_modules", tool.entry), ...tool.args, ...extra],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        TMPDIR: temporary,
        TEMP: temporary,
        TMP: temporary,
        NODE_OPTIONS: permissions.map((permission) => JSON.stringify(permission)).join(" "),
        PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ""}`,
      },
    },
  );
  const stop = () => child.kill("SIGTERM");
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      if (signal) reject(new Error(`${name} stopped with ${signal}`));
      else resolve(code ?? 1);
    });
  });
}

const [name, ...arguments_] = process.argv.slice(2);
const extra = arguments_.filter((argument, index) => index !== 0 || argument !== "--");
if (!name) throw new Error("Specify a named repository tool.");
for (const step of sequences[name] ?? [name]) {
  const code = await run(step, extra);
  if (code !== 0) {
    process.exitCode = code;
    break;
  }
}
