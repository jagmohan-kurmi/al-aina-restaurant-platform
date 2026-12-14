import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const appDirectory = resolve(fileURLToPath(new URL(".", import.meta.url)));
const projectDirectory = resolve(appDirectory, "../..");
const publicDirectory = resolve(appDirectory, "public");
const port = Number(process.env.PORT || 4173);
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

function resolveRequest(pathname) {
  if (pathname === "/" || pathname === "/menu-review.html") {
    return resolve(publicDirectory, "menu-review.html");
  }

  if (pathname === "/menu-reference.json") {
    return resolve(projectDirectory, "data", "menu-reference.json");
  }

  const requestedFile = resolve(publicDirectory, `.${pathname}`);
  if (!requestedFile.startsWith(`${publicDirectory}${sep}`)) {
    return null;
  }

  return requestedFile;
}

const server = createServer(async (request, response) => {
  const method = request.method || "GET";
  if (method !== "GET" && method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD", "Content-Length": "0" });
    response.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
  } catch {
    response.writeHead(400, { "Content-Length": "0" });
    response.end();
    return;
  }

  const filePath = resolveRequest(pathname);
  if (!filePath) {
    response.writeHead(404, { "Content-Length": "0" });
    response.end();
    return;
  }

  try {
    const body = await readFile(filePath);
    const headers = {
      "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'"
    };
    response.writeHead(200, headers);
    response.end(method === "HEAD" ? undefined : body);
  } catch (error) {
    const missing = error && error.code === "ENOENT";
    response.writeHead(missing ? 404 : 500, {
      "Content-Length": "0",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Internal menu review at http://127.0.0.1:${port}`);
  console.log("Bound to localhost only; this is not a public production server.");
});
