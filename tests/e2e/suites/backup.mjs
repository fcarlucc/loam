// Backing up and restoring through the app: the last suite, since a restore replaces every chat of the others.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { chat } from "../helpers/http.mjs";
import { waitFor } from "../helpers/app.mjs";

export function backupSuite(env) {
  const download = async () => Buffer.from(await (await env.api.post("/api/backup")).arrayBuffer());
  const put = (id, offset, piece) =>
    fetch(`${env.app.url}/api/restore/${id}`, { method: "PUT", headers: { Origin: env.app.url, "X-Offset": String(offset) }, body: piece });
  async function upload(bytes) {
    const { data } = await env.api.json("/api/restore", { method: "POST" });
    for (let at = 0; at < bytes.length; at += data.pieceBytes) {
      const res = await put(data.id, at, bytes.subarray(at, at + data.pieceBytes));
      assert.equal(res.status, 200);
      assert.equal((await res.json()).size, Math.min(bytes.length, at + data.pieceBytes));
    }
    return data.id;
  }
  const act = (id, action) => env.api.json(`/api/restore/${id}`, { method: "POST", body: { action } });

  describe("backup and restore", () => {
    it("a backup far larger than a request may be brings every chat back, and what it replaced is kept", async () => {
      const kept = await chat(env.api, { chatId: null, content: "Kept in the backup", model: "fake:latest" });
      // Made larger than the 10 MB the request guard lets through.
      const folder = mkdtempSync(join(tmpdir(), "loam-e2e-backup-"));
      const file = join(folder, "backup.db");
      writeFileSync(file, await download());
      const db = new DatabaseSync(file);
      const first = db.prepare("SELECT id FROM messages WHERE chat_id = ? ORDER BY id").get(kept.id).id;
      db.prepare("INSERT INTO attachments (message_id, name, type, kind, size, data, created_at) VALUES (?, 'big.png', 'image/png', 'image', 12000000, randomblob(12000000), 1)").run(first);
      db.prepare("INSERT INTO attachments (message_id, name, type, kind, size, data, created_at) VALUES (?, 'page.png', 'text/html', 'image', 3, x'616263', 1)").run(first);
      const { n } = db.prepare("SELECT count(*) AS n FROM chats").get();
      db.close();
      const bytes = readFileSync(file);
      rmSync(folder, { recursive: true });
      assert.ok(bytes.length > 12_000_000);

      const later = await chat(env.api, { chatId: null, content: "Written after the backup", model: "fake:latest" });
      const id = await upload(bytes);
      assert.equal((await act(id, "restore")).status, 400, "not before it was checked");
      const checked = await act(id, "check");
      assert.equal(checked.status, 200, JSON.stringify(checked.data));
      assert.equal(checked.data.summary.chats, n);
      assert.equal((await env.api.json(`/api/chats/${later.id}`)).status, 200, "checking changes nothing");

      const restored = await act(id, "restore");
      assert.equal(restored.status, 200, JSON.stringify(restored.data));
      assert.equal((await env.api.json("/api/chats")).data.chats.length, n);
      assert.equal((await env.api.json(`/api/chats/${later.id}`)).status, 404);
      const { messages } = (await env.api.json(`/api/chats/${kept.id}`)).data;
      assert.equal(messages[0].content, "Kept in the backup");
      const [big, page] = messages[0].attachments;
      assert.equal((await (await env.api.get(`/api/attachments/${big.id}`)).arrayBuffer()).byteLength, 12_000_000);
      assert.equal((await env.api.get(`/api/attachments/${page.id}`)).status, 404, "a file can't be served as a web page");

      // What was there before, on its own in a file only this user can read.
      assert.ok(restored.data.copy.startsWith(join(env.app.dataDir, "backups")) || restored.data.copy.includes("/backups/"));
      assert.equal(statSync(restored.data.copy).mode & 0o777, 0o600);
      const copy = new DatabaseSync(restored.data.copy, { readOnly: true });
      assert.ok(copy.prepare("SELECT 1 FROM chats WHERE id = ?").get(later.id));
      copy.close();
      assert.equal((await act(id, "restore")).status, 404, "once only");

      // And the app goes on: a reply is written to the restored chat.
      const more = await chat(env.api, { chatId: kept.id, content: "and more", model: "fake:latest" });
      assert.equal(more.id, kept.id);
    });

    it("a piece out of place, a file that isn't a backup and an unknown id are refused", async () => {
      const before = env.db.counts();
      const { id } = (await env.api.json("/api/restore", { method: "POST" })).data;
      assert.equal((await put(id, 5, Buffer.from("abc"))).status, 400);
      assert.equal((await put(id, 0, Buffer.from("not a database"))).status, 200);
      assert.equal((await put(id, 0, Buffer.from("again"))).status, 400);
      const { status, data } = await act(id, "check");
      assert.equal(status, 400);
      assert.match(data.error, /isn't a Loam backup/);
      assert.equal((await act(id, "check")).status, 404, "it is dropped");
      assert.equal((await act("nope", "restore")).status, 404);
      assert.deepEqual(env.db.counts(), before);
    });

    it("leaves none of its working files behind", async () => {
      const folders = () => readdirSync(tmpdir()).filter((f) => /^loam-(restore|backup)-\w{6}$/.test(f));
      const before = new Set(folders());
      await download();
      const id = await upload(await download());
      assert.equal((await env.api.delete(`/api/restore/${id}`)).status, 200);
      await waitFor(() => folders().every((f) => before.has(f) || !existsSync(join(tmpdir(), f))), { what: "the working files to go", timeout: 5000 });
    });
  });
}
