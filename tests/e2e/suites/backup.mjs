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
      // Every chat has a number never used here: a page left open on the old ones can't reach another by mistake.
      const { chats } = (await env.api.json("/api/chats")).data;
      assert.ok(chats.every((c) => c.id > later.id));
      for (const old of [kept.id, later.id]) {
        assert.equal((await env.api.json(`/api/chats/${old}`, { method: "DELETE" })).status, 404);
        assert.equal((await env.api.json("/api/chat", { method: "POST", body: { chatId: old, content: "to the old one", model: "fake:latest" } })).status, 404);
      }
      assert.equal((await env.api.json("/api/chats")).data.chats.length, n);
      const now = chats.find((c) => c.title === "Kept in the backup").id;
      const { messages } = (await env.api.json(`/api/chats/${now}`)).data;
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
      const more = await chat(env.api, { chatId: now, content: "and more", model: "fake:latest" });
      assert.equal(more.id, now);
    });

    it("a message on its way while a backup is restored is written nowhere", async () => {
      const old = await chat(env.api, { chatId: null, content: "Before the restore", model: "fake:latest" });
      const id = await upload(await download());
      assert.equal((await act(id, "check")).status, 200);
      env.ollama.installed.set("unasked:latest", { size: 1 }); // the app doesn't know yet what it can do, and asks
      const release = env.ollama.holdShow();
      try {
        const seen = env.ollama.requests.length;
        const sending = env.api.json("/api/chat", { method: "POST", body: { chatId: old.id, content: "Too late", model: "unasked:latest" } });
        await waitFor(() => env.ollama.since(seen).some((r) => r.path === "/api/show"), { what: "the app to ask about the model" });
        assert.equal((await act(id, "restore")).status, 200);
        const before = env.db.counts();
        release();
        assert.equal((await sending).status, 409);
        assert.deepEqual(env.db.counts(), before);
      } finally {
        release();
        env.ollama.installed.delete("unasked:latest");
      }
    });

    it("what was there is kept even if a restore fails", async () => {
      const id = await upload(await download());
      const { data } = await act(id, "check");
      const copies = () => readdirSync(join(env.app.dataDir, "backups")).length;
      const before = copies();
      // A database that refuses the chats of the backup.
      const db = new DatabaseSync(join(env.app.dataDir, "loam.db"));
      db.exec("CREATE TRIGGER refuse BEFORE INSERT ON chats BEGIN SELECT RAISE(ABORT, 'refused'); END");
      try {
        const res = await act(id, "restore");
        assert.equal(res.status, 500);
        assert.match(res.data.error, /^The restore failed \(refused\)\. A copy of your chats from before it is in .*before-restore-.*\.db$/);
      } finally {
        db.exec("DROP TRIGGER refuse");
        db.close();
      }
      assert.equal(copies(), before + 1);
      assert.equal((await env.api.json("/api/chats")).data.chats.length, data.summary.chats, "nothing was replaced");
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
