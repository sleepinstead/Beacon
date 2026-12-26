import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../backend/server.mjs", import.meta.url));
async function until(check) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error("Timed out waiting for Beacon.");
}

test("a local demo can be recorded, reviewed, exported and cleared", async t => {
  const directory = await mkdtemp(join(tmpdir(), "beacon-api-"));
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, BEACON_PORT: String(port), BEACON_DATA_DIR: directory, BEACON_SERVE_FRONTEND: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostic = "";
  child.stderr.on("data", chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  child.stdout.resume();
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill("SIGTERM");
    const stop = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { await exited; } finally { clearTimeout(stop); }
    await rm(directory, { recursive: true, force: true });
  });

  const request = (path, method = "GET", body, headers = {}) => fetch(origin + "/api" + path, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(1500),
  });
  await until(async () => {
    if (child.exitCode !== null) throw new Error("Beacon exited during startup. " + diagnostic);
    try { return (await request("/status")).ok; }
    catch { return false; }
  });

  const initial = await request("/status");
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.equal((await initial.json()).id, null);
  assert.equal((await request("/status", "GET", undefined, { Origin: "https://example.invalid" })).status, 403);
  assert.equal((await request("/status", "GET", undefined, { Origin: origin })).status, 200);
  assert.equal((await request("/settings", "PUT", { retention: 0 })).status, 422);
  assert.equal((await request("/settings", "PUT", { demoPace: "unknown" })).status, 422);
  const paceChange = await request("/settings", "PUT", { demoPace: "fast" });
  assert.equal(paceChange.status, 200);
  assert.equal((await (await request("/settings")).json()).demoPace, "fast");
  assert.equal((await request("/start", "POST", { mode: "demo" }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await request("/start", "POST", { mode: "x".repeat(8192) })).status, 413);
  assert.equal((await request("/start", "POST", { mode: "unknown" })).status, 422);
  const session = await (await request("/start", "POST", { mode: "demo" })).json();
  assert.equal(session.mode, "demo");
  assert.equal((await request("/sessions", "DELETE")).status, 409);

  const summary = await until(async () => {
    const value = await (await request(`/sessions/${session.id}?span=all`)).json();
    return value.packets > 0 ? value : null;
  });
  assert.equal(summary.session.id, session.id);
  assert.equal((await request("/stop", "POST")).status, 200);
  const [saved] = await (await request("/sessions")).json();
  assert.equal(saved.id, session.id);
  assert.ok(saved.ended >= saved.started);

  assert.equal((await request(`/sessions/${session.id}?span=invalid`)).status, 422);
  const report = await request(`/sessions/${session.id}/export`);
  assert.equal(report.status, 200);
  assert.equal(report.headers.get("content-disposition"), `attachment; filename="beacon-session-${session.id}.csv"`);
  assert.match(report.headers.get("content-type"), /text\/csv/);
  assert.match(await report.text(), /Protocol,Source,Packets,Bytes/);
  assert.equal((await request("/alerts/search?sort=unknown")).status, 422);
  assert.equal((await request("/alerts/search?limit=0")).status, 422);
  assert.equal((await request("/alerts/search?session=9999")).status, 404);
  assert.equal((await (await request("/alerts/search?severity=high&sort=risk")).json()).alerts.length, 0);

  assert.equal((await request("/trusted", "POST", { address: "not-an-ip" })).status, 422);
  assert.equal((await (await request("/trusted", "POST", { address: "192.0.2.31" })).json())[0].address, "192.0.2.31");
  assert.deepEqual(await (await request("/trusted", "DELETE", { address: "192.0.2.31" })).json(), []);

  const second = await (await request("/start", "POST", { mode: "demo" })).json();
  assert.equal((await request(`/sessions/${second.id}`, "DELETE")).status, 409);
  await request("/stop", "POST");
  assert.deepEqual(await (await request(`/sessions/${second.id}`, "DELETE")).json(), { deleted: second.id });
  assert.equal((await request(`/sessions/${second.id}`, "DELETE")).status, 404);
  assert.deepEqual(await (await request("/sessions", "DELETE")).json(), { deletedSessions: 1 });
  assert.deepEqual(await (await request("/sessions")).json(), []);
  assert.deepEqual(await (await request("/alerts")).json(), []);
});
