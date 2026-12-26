import { createServer } from "node:http";
import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Monitor } from "./monitor.mjs";
import { prepareFrontend, serveFrontend } from "./frontend.mjs";
import { alertSorts, ApiError, demoPaceIntervals, limits, maxAlertPage, migrateLegacyDatabase, settingMinimum, Storage } from "./storage.mjs";

// Accept the old variable names so existing installations keep their port and database.
const configuredDataDir = process.env.BEACON_DATA_DIR || process.env.WIRE_DATA_DIR || process.env.ITDS_DATA_DIR;
const dataDir = configuredDataDir || fileURLToPath(new URL("../data/", import.meta.url));
const database = join(dataDir, "database.sqlite");
const legacyDatabase = join(configuredDataDir || fileURLToPath(new URL("./data/", import.meta.url)), "itds.sqlite3");
const capturePipe = fileURLToPath(new URL("./capture.pipe", import.meta.url));
const serveBuiltFrontend = (process.env.BEACON_SERVE_FRONTEND ?? process.env.WIRE_SERVE_FRONTEND) === "1";
const apiPort = Number(process.env.BEACON_PORT ?? process.env.WIRE_PORT ?? process.env.ITDS_PORT ?? 4174);
if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
  throw new Error("BEACON_PORT must be an integer from 1 to 65535.");
}
const hostnames = ["127.0.0.1", "localhost"];
const localAuthorities = new Set(hostnames.flatMap(host =>
  [host, ...[4173, apiPort].map(port => `${host}:${port}`)]
));
const allowedOrigins = new Set([...localAuthorities].filter(host => host.includes(":")).map(host => `http://${host}`));
const maxBodyBytes = 8192;
const shutdownTimeout = 5000;
let storage;
let monitor;
let shuttingDown = false;
let activeExports = 0;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function body(request) {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Send an application/json request.");
  }
  if (Number(request.headers["content-length"]) > maxBodyBytes) {
    throw new ApiError(413, "Request body is too large.");
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw new ApiError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  let result;
  try { result = JSON.parse(Buffer.concat(chunks)); }
  catch { throw new ApiError(400, "Request body is not valid JSON."); }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new ApiError(422, "Expected a JSON object.");
  }
  return result;
}

function parseSettings(data, current) {
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(limits, key) && key !== "demoPace" && key !== "sound") {
      throw new ApiError(422, "Unknown settings field.");
    }
  }
  const config = { ...current };
  for (const [key, max] of Object.entries(limits)) {
    if (!Object.hasOwn(data, key)) continue;
    const value = data[key];
    const min = settingMinimum(key);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new ApiError(422, `${key} must be an integer from ${min} to ${max}.`);
    }
    config[key] = value;
  }
  if (Object.hasOwn(data, "demoPace")) {
    if (typeof data.demoPace !== "string" || !Object.hasOwn(demoPaceIntervals, data.demoPace)) {
      throw new ApiError(422, "Choose a supported demo pace.");
    }
    config.demoPace = data.demoPace;
  }
  if (Object.hasOwn(data, "sound")) {
    if (typeof data.sound !== "boolean") throw new ApiError(422, "Sound must be on or off.");
    config.sound = data.sound;
  }
  return config;
}

function integer(value, name) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)) {
    throw new ApiError(422, `${name} must be an integer.`);
  }
  return number;
}

function alertSearch(params) {
  const session = params.get("session");
  const severity = params.get("severity");
  const query = (params.get("q") ?? "").trim();
  const sort = params.get("sort") ?? "time";
  const order = params.get("order") ?? "desc";
  const limit = integer(params.get("limit") ?? "100", "Limit");
  if (severity !== null && !["high", "medium", "low"].includes(severity)) throw new ApiError(422, "Choose a supported severity.");
  if (query.length > 100) throw new ApiError(422, "Search for 100 characters or fewer.");
  if (!Object.hasOwn(alertSorts, sort) || (order !== "asc" && order !== "desc")) throw new ApiError(422, "Choose a supported sort order.");
  if (limit < 1 || limit > maxAlertPage) throw new ApiError(422, `Limit must be from 1 to ${maxAlertPage}.`);
  return { session: session === null ? null : integer(session, "Session ID"), severity, query, sort, ascending: order === "asc", limit };
}

async function route(request, response) {
  if (!localAuthorities.has(request.headers.host?.toLowerCase()) ||
      (request.headers.origin !== undefined && !allowedOrigins.has(request.headers.origin))) {
    throw new ApiError(403, "Local access only.");
  }
  if (shuttingDown || !storage || !monitor) throw new ApiError(503, "The backend is unavailable.");
  if (!request.url?.startsWith("/") || request.url.startsWith("//")) {
    throw new ApiError(400, "Invalid request target.");
  }
  let url;
  try { url = new URL(request.url, `http://127.0.0.1:${apiPort}`); }
  catch { throw new ApiError(400, "Invalid request target."); }
  if (serveBuiltFrontend && !url.pathname.startsWith("/api/") &&
      url.pathname !== "/api" && await serveFrontend(request, response, url.pathname)) return;
  // Navigation to the UI can come from another site. Browser requests to the API cannot.
  if (request.headers["sec-fetch-site"] === "cross-site") {
    throw new ApiError(403, "Local access only.");
  }
  switch (request.method + " " + url.pathname) {
    case "GET /api/status":
      return monitor.status();
    case "POST /api/start": {
      const data = await body(request);
      const { mode } = data;
      if (Object.keys(data).some(key => key !== "mode") || (mode !== "live" && mode !== "demo")) throw new ApiError(422, "Choose Demo or Live capture.");
      if (shuttingDown) throw new ApiError(503, "The backend is stopping.");
      return monitor.serial(() => monitor.start(mode));
    }
    case "POST /api/stop":
      return monitor.serial(() => monitor.stop());
    case "GET /api/settings":
      return storage.settings();
    case "PUT /api/settings": {
      const data = await body(request);
      return monitor.serial(() => monitor.updateSettings(parseSettings(data, storage.settings())));
    }
    case "PATCH /api/settings/sound": {
      const data = await body(request);
      const { sound } = data;
      if (Object.keys(data).some(key => key !== "sound") || typeof sound !== "boolean") throw new ApiError(422, "Sound must be on or off.");
      return monitor.serial(() => {
        const config = { ...storage.settings(), sound };
        storage.saveSettings(config);
        return config;
      });
    }
    case "GET /api/sessions":
      return storage.sessions();
    case "DELETE /api/sessions":
      return monitor.serial(() => {
        if (monitor.status().id !== null) throw new ApiError(409, "Stop monitoring before clearing the database.");
        if (activeExports) throw new ApiError(409, "Wait for the report export to finish before clearing the database.");
        return { deletedSessions: storage.clearSessions() };
      });
    case "GET /api/alerts": {
      const after = url.searchParams.get("after");
      return storage.alerts(after === null ? null : integer(after, "Alert cursor"));
    }
    case "GET /api/alerts/search":
      return storage.searchAlerts(alertSearch(url.searchParams));
    case "GET /api/trusted":
      return storage.trusted();
    case "POST /api/trusted":
    case "DELETE /api/trusted": {
      const data = await body(request);
      if (Object.keys(data).some(key => key !== "address")) throw new ApiError(422, "Send one address.");
      return monitor.serial(() => request.method === "POST" ? storage.trust(data.address) : storage.untrust(data.address));
    }
  }

  const session = /^\/api\/sessions\/(\d+)(\/export)?$/.exec(url.pathname);
  if (request.method === "GET" && session) {
    const id = integer(session[1], "Session ID");
    if (session[2]) {
      const record = storage.session(id);
      if (record.ended === null) throw new ApiError(409, "Stop monitoring before exporting this session.");
      if (activeExports >= 3) throw new ApiError(429, "Wait for an existing report export to finish.");
      const release = storage.protectSession(id);
      activeExports++;
      try {
        response.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="beacon-session-${id}.csv"`,
        });
        await pipeline(Readable.from(storage.export(id, record)), response, { signal: AbortSignal.timeout(30000) });
      } finally {
        activeExports--;
        release();
      }
      return;
    }
    const span = url.searchParams.get("span") ?? "all";
    if (span !== "all" && span !== "minute") throw new ApiError(422, "Choose a supported time range.");
    return storage.summary(id, span, monitor.recent(id));
  }
  if (request.method === "DELETE" && session && !session[2]) {
    const id = integer(session[1], "Session ID");
    return monitor.serial(() => {
      if (monitor.status().id === id) throw new ApiError(409, "Stop monitoring before deleting this session.");
      storage.deleteSession(id);
      return { deleted: id };
    });
  }
  throw new ApiError(404, "Endpoint not found.");
}

const server = createServer({
  connectionsCheckingInterval: 1000,
  headersTimeout: 5000,
  requestTimeout: 10000,
  keepAliveTimeout: 4000,
  maxHeaderSize: 8192,
}, async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const result = await route(request, response);
    if (!response.headersSent) json(response, 200, result);
  } catch (error) {
    if (response.destroyed) return;
    const expected = error instanceof ApiError;
    if (!expected) console.error(error);
    if (response.headersSent) {
      response.destroy();
    } else {
      if (expected && error.status === 413) response.setHeader("Connection", "close");
      json(response, expected ? error.status : 500, { detail: expected ? error.message : "The backend could not complete the request." });
    }
  }
});

server.on("error", error => {
  console.error(error.code === "EADDRINUSE"
    ? `Beacon can’t start because port ${apiPort} is already in use. Stop the app using it or set BEACON_PORT to a free port.`
    : `Beacon API: ${error.message}`);
  process.exitCode = 1;
});
if (serveBuiltFrontend) {
  try {
    await prepareFrontend();
  } catch (error) {
    console.error("Beacon could not load the frontend build. Run npm run build first.");
    console.error(error.message);
    process.exit(1);
  }
}
server.listen(apiPort, "127.0.0.1", () => {
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const directory = lstatSync(dataDir.replace(/\/+$/, "") || "/");
    if (!directory.isDirectory() || directory.uid !== process.getuid() ||
        (directory.mode & 0o077) !== 0) {
      throw new Error("Beacon’s data directory must be a private directory owned by the current user (mode 0700).");
    }
    migrateLegacyDatabase(legacyDatabase, database);
    storage = new Storage(database);
    storage.recoverSessions();
    monitor = new Monitor(storage, capturePipe);
    if (process.send) {
      process.send({ ready: true });
    } else {
      console.log(`http://127.0.0.1:${apiPort}${serveBuiltFrontend ? "/monitor" : ""}`);
    }
  } catch (error) {
    console.error("Beacon startup:", error.message);
    storage?.db.close();
    server.close();
    process.exitCode = 1;
  }
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const timer = setTimeout(() => server.closeAllConnections(), shutdownTimeout);
  timer.unref();
  const stopped = monitor?.serial(() => monitor.stop()) ?? Promise.resolve();
  const results = await Promise.allSettled([closed, stopped]);
  clearTimeout(timer);
  for (const result of results) {
    if (result.status !== "rejected") continue;
    console.error("Beacon shutdown:", result.reason.message);
    process.exitCode = 1;
  }
  storage?.db.close();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
