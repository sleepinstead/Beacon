import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrateLegacyDatabase, Storage } from "../backend/storage.mjs";

test("risk scores use the configured baseline, distinct recent rules, and a 100-point cap", t => {
  const storage = new Storage(":memory:");
  t.after(() => storage.db.close());
  const id = storage.start("demo", 30);
  const source = "192.0.2.42";
  storage.saveSettings({ ...storage.settings(), scoreEcho: 0 });
  storage.writeBatch(id, [], [
    [102, "ports", source, 24, 12],
    [100, "echo", source, 12, 12],
    [101, "echo", source, 12, 12],
    [103, "ssh", source, 5, 5],
    [104, "ports", "192.0.2.43", 12, 12],
    [164, "ports", source, 12, 12],
  ]);
  storage.saveSettings({ ...storage.settings(), scoreEcho: 50, scorePorts: 1 });
  const scores = storage.alerts(null).reverse().map(alert => alert.score);
  assert.deepEqual(scores, [0, 0, 90, 100, 65, 65]);
});

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "beacon-storage-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function memoryStorage(t) {
  const storage = new Storage(":memory:");
  t.after(() => storage.db.close());
  return storage;
}

test("creates private databases and tightens permissions on existing databases", t => {
  const directory = temporaryDirectory(t);
  const filename = join(directory, "database.sqlite");
  new Storage(filename).db.close();
  assert.equal(statSync(filename).mode & 0o777, 0o600);
  chmodSync(filename, 0o644);
  new Storage(filename).db.close();
  assert.equal(statSync(filename).mode & 0o777, 0o600);
  const alias = join(directory, "alias.sqlite");
  symlinkSync(filename, alias);
  assert.throws(() => new Storage(alias), { code: "ELOOP" });
});

test("moves a legacy WAL database and backfills cached totals", t => {
  const directory = temporaryDirectory(t);
  const legacy = join(directory, "itds.sqlite3");
  const filename = join(directory, "database.sqlite");
  const db = new DatabaseSync(legacy);
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT NOT NULL, started REAL NOT NULL, ended REAL);
      CREATE TABLE traffic (session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE, ts INTEGER, protocol TEXT, source TEXT, packets INTEGER, bytes INTEGER, PRIMARY KEY(session_id, ts, protocol, source));
      CREATE TABLE alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE, ts REAL, rule TEXT, source TEXT, observed INTEGER, threshold INTEGER);
      INSERT INTO sessions VALUES (1, 'demo', 1700000000, 1700000001);
      INSERT INTO traffic VALUES (1, 1700000000, 'TCP', '192.0.2.1', 3, 200);
      INSERT INTO traffic VALUES (1, 1700000001, 'UDP', '192.0.2.2', 4, 300);
      INSERT INTO alerts VALUES (1, 1, 1700000000, 'syn', '192.0.2.1', 30, 30);
    `);
  } finally {
    db.close();
  }
  migrateLegacyDatabase(legacy, filename);
  assert.equal(existsSync(legacy), false);
  assert.equal(statSync(filename).mode & 0o777, 0o600);
  for (let i = 0; i < 2; i++) {
    const storage = new Storage(filename);
    try {
      assert.equal(storage.db.prepare("PRAGMA journal_mode").get().journal_mode, "delete");
      const [{ packets, bytes, alerts }] = storage.sessions();
      assert.deepEqual({ packets, bytes, alerts }, { packets: 7, bytes: 500, alerts: 1 });
    } finally {
      storage.db.close();
    }
  }
});

test("keeps cached totals consistent across writes, rollbacks and cascades", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  const timestamp = Math.floor(Date.now() / 1000);
  const traffic = [timestamp, "TCP", "192.0.2.1", 3, 192];
  storage.writeBatch(id, [traffic], [[timestamp, "syn", "192.0.2.1", 30, 30]]);
  storage.writeBatch(id, [traffic], []);
  storage.db.exec(`
    CREATE TRIGGER reject_alert BEFORE INSERT ON alerts
    BEGIN SELECT RAISE(ABORT, 'rollback fixture'); END;
  `);
  assert.throws(() => storage.writeBatch(id, [traffic], [[timestamp, "syn", "192.0.2.1", 30, 30]]), /rollback fixture/);
  const [{ packets, bytes, alerts }] = storage.sessions();
  assert.deepEqual({ packets, bytes, alerts }, { packets: 6, bytes: 384, alerts: 1 });
  assert.equal(storage.summary(id, "all", []).packets, 6);
  assert.equal(storage.clearSessions(), 1);
  assert.equal(storage.db.prepare("SELECT COUNT(*) AS count FROM session_totals").get().count, 0);
  assert.deepEqual(storage.sessions(), []);
});

test("keeps summaries within the requested time range", t => {
  const storage = memoryStorage(t);
  const end = Math.floor(Date.now() / 1000);
  const id = storage.start("demo", 30);
  storage.db.prepare("UPDATE sessions SET started=?, ended=? WHERE id=?").run(end - 120, end + 0.3, id);
  const timestamps = [end - 90, end - 59, end, end + 1];
  storage.writeBatch(id,
    timestamps.map(ts => [ts, "TCP", "192.0.2.1", 1, 64]),
    timestamps.map(ts => [ts + 0.2, "syn", "192.0.2.1", 30, 30]),
  );
  const minute = storage.summary(id, "minute", timestamps.map(ts => ({ ts })));
  assert.equal(minute.elapsed, 60);
  assert.equal(minute.packets, 2);
  assert.equal(minute.alert_count, 2);
  assert.equal(minute.recent.length, 2);
  assert.equal(storage.summary(id, "all", []).packets, 3);
});

test("rejects corrupt persisted retention before recovery changes records", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  storage.db.prepare("INSERT INTO settings VALUES (1, ?)").run(JSON.stringify({ retention: null }));
  assert.throws(() => storage.recoverSessions(), /Stored settings are invalid/);
  assert.equal(storage.session(id).ended, null);
});

test("protects spreadsheet imports while preserving numeric CSV fields", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  const timestamp = Math.floor(Date.now() / 1000);
  storage.writeBatch(id, [[timestamp, "TCP", "-draft,1", 1, 64]], []);
  assert.match([...storage.export(id, storage.session(id))].join(""), /,"'-draft,1",1,64\r\n/);
});

test("displays unfamiliar legacy rule names without breaking the alert list", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  const timestamp = Math.floor(Date.now() / 1000);
  storage.writeBatch(id, [], [[timestamp, "retired-rule", "192.0.2.1", 30, 30]]);
  assert.equal(storage.alerts(null)[0].title, "Unrecognized alert");
  assert.equal(storage.summary(id, "all", []).alert_count, 1);
});

test("streams tied traffic and alert timestamps across page boundaries", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  const timestamp = Math.floor(Date.now() / 1000);
  const traffic = Array.from({ length: 300 }, (_, index) => [timestamp, "TCP", "source-" + index, 1, 64]);
  const alerts = Array.from({ length: 300 }, (_, index) => [timestamp, "syn", "source-" + index, 30, 30]);
  storage.writeBatch(id, traffic, alerts);
  const report = [...storage.export(id, storage.session(id))].join("");
  for (const index of [0, 255, 256, 299]) {
    assert.equal(report.split(",source-" + index + ",").length, 3);
  }
  assert.equal((report.match(/,source-/g) ?? []).length, 600);
});

test("retention preserves a session until all of its exports release it", t => {
  const storage = memoryStorage(t);
  const id = storage.start("demo", 30);
  const old = storage.start("demo", 30);
  storage.db.prepare("UPDATE sessions SET ended=?").run(1700000000);
  const firstRelease = storage.protectSession(id);
  const secondRelease = storage.protectSession(id);

  firstRelease();
  firstRelease();
  storage.cleanup(1);
  assert.equal(storage.session(id).id, id);
  assert.throws(() => storage.session(old), { status: 404 });

  secondRelease();
  storage.cleanup(1);
  assert.throws(() => storage.session(id), { status: 404 });
});

test("alert search filters, sorts and counts every match beyond the returned page", t => {
  const storage = new Storage(":memory:");
  t.after(() => storage.db.close());
  const first = storage.start("demo", 30);
  const second = storage.start("demo", 30);
  storage.writeBatch(first, [], [[900, "echo", "192.0.2.1", 12, 12], [1000, "ssh", "192.0.2.2", 5, 5], [2000, "ports", "192.0.2.1", 12, 12]]);
  storage.writeBatch(second, [], [[3000, "ports", "198.51.100.9", 12, 12]]);
  const page = storage.searchAlerts({ limit: 2 });
  assert.equal(page.total, 4);
  assert.deepEqual(page.alerts.map(alert => alert.ts), [3000, 2000]);
  assert.deepEqual(storage.searchAlerts({ sort: "risk" }).alerts.map(alert => alert.score), [85, 65, 65, 25]);
  assert.deepEqual(storage.searchAlerts({ sort: "severity", ascending: true }).alerts.map(alert => alert.severity), ["low", "medium", "medium", "high"]);
  assert.equal(storage.searchAlerts({ query: "PORT SCAN" }).total, 2);
  assert.equal(storage.searchAlerts({ query: "192.0.2.1", severity: "medium", session: first }).total, 1);
  assert.equal(storage.searchAlerts({ query: "%" }).total, 0);
  assert.deepEqual(storage.searchAlerts({ session: first }).timeline.map(row => [row.ts, row.severity, row.count]),
    [[900, "high", 1], [900, "low", 1], [1800, "medium", 1]]);
});

test("trusted addresses match equivalent IPv6 spellings and survive clearing sessions", t => {
  const storage = new Storage(":memory:");
  t.after(() => storage.db.close());
  storage.trust(" 2001:0DB8:0:0:0:0:0:1 ");
  storage.trust("2001:db8::1");
  assert.equal(storage.trusted().length, 1);
  assert.equal(storage.isTrusted("2001:db8::1"), true);
  assert.equal(storage.isTrusted("192.0.2.1"), false);
  assert.throws(() => storage.trust("fe80::1%en0"), /valid IPv4 or IPv6/);
  storage.clearSessions();
  assert.equal(storage.isTrusted("2001:db8::1"), true);
  storage.untrust("2001:DB8::1");
  assert.equal(storage.isTrusted("2001:db8::1"), false);
});

test("deleting a session removes only its records and respects a running export", t => {
  const storage = new Storage(":memory:");
  t.after(() => storage.db.close());
  const kept = storage.start("demo", 30);
  const removed = storage.start("demo", 30);
  for (const id of [kept, removed]) storage.writeBatch(id, [[100, "TCP", "192.0.2.1", 1, 60]], [[100, "ssh", "192.0.2.1", 5, 5]]);
  const release = storage.protectSession(removed);
  assert.throws(() => storage.deleteSession(removed), /export/);
  release();
  storage.deleteSession(removed);
  assert.deepEqual(storage.sessions().map(session => session.id), [kept]);
  assert.equal(storage.searchAlerts({}).total, 1);
  assert.throws(() => storage.deleteSession(removed), /not found/);
});
