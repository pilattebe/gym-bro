import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep } from "node:path";

// The app is production-built; explicit fixture imports are transformed by Vite.
const root = resolve("dist");
const sourceOrigin = "http://127.0.0.1:18765";
const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", sourceOrigin);
    if (/^\/(?:src\/|@(?:vite|id|fs)\/|node_modules\/)/.test(url.pathname)) {
      const source = await fetch(url);
      const body = Buffer.from(await source.arrayBuffer());
      response
        .writeHead(source.status, {
          "Content-Type": source.headers.get("content-type") ?? "text/javascript",
          "Cache-Control": "no-cache",
          "Content-Length": body.byteLength,
        })
        .end(body);
      return;
    }
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = resolve(root, `.${path}`);
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }
    const body = await readFile(file);
    const type = path.endsWith(".html")
      ? "text/html"
      : /\.(?:js|mjs)$/.test(path)
        ? "text/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : path.endsWith(".webmanifest") || path.endsWith(".json")
            ? "application/json"
            : path.endsWith(".png")
              ? "image/png"
              : path.endsWith(".svg")
                ? "image/svg+xml"
                : "application/octet-stream";
    response
      .writeHead(200, {
        "Content-Type": type,
        "Cache-Control": "no-cache",
        "Content-Length": body.byteLength,
      })
      .end(body);
  })().catch(() => response.writeHead(404).end());
});

server.listen(18767, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
}
