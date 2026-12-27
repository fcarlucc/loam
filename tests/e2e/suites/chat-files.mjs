// Exporting a chat whole, and importing chats from a file: what comes back is what left, and a bad file changes nothing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chat } from "../helpers/http.mjs";

const MODEL = "fake:latest";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export function chatFilesSuite(env) {
  const exported = async (id) => (await env.api.json(`/api/chats/${id}/export`)).data;
  const send = (body) => env.api.json("/api/import", { method: "POST", body });
  const importing = (chats, more = {}) => send({ id: `t${Math.random()}`, piece: 0, last: true, text: JSON.stringify(chats), ...more });
  const latest = async (title) => (await env.api.json("/api/chats")).data.chats.filter((c) => c.title === title).sort((a, b) => b.id - a.id)[0];
  const remove = (...ids) => Promise.all(ids.map((id) => env.api.delete(`/api/chats/${id}`)));
  const simple = (more = {}, message = {}) => ({ title: "Imported", created_at: 1000, updated_at: 2000, leaf: 0, messages: [{ parent: null, role: "user", content: "hi", created_at: 1000, ...message }], ...more });

  describe("chats as files", () => {
    it("a chat comes back whole: versions, files, settings, dates, and the branch on screen", async () => {
      const attachments = [{ name: "dot.png", type: "image/png", kind: "image", data: PNG }, { name: "a.txt", type: "text/plain", kind: "text", data: "héllo" }];
      const { id } = await chat(env.api, { chatId: null, content: "Look at zanzibarfile", model: "seer:latest", attachments, settings: { system: "Be brief" } });
      const reply = (await env.api.json(`/api/chats/${id}`)).data.messages[1];
      await chat(env.api, { chatId: id, regenerate: reply.id, model: MODEL });
      await env.api.json(`/api/chats/${id}`, { method: "PATCH", body: { title: "Round trip", pinned: true } });
      await env.api.post(`/api/chats/${id}/select`, { messageId: reply.id });
      const file = await exported(id);
      assert.equal(file.messages.length, 3);
      assert.equal(file.leaf, 1);
      assert.equal(file.pinned, true);
      assert.deepEqual(file.messages.map((m) => m.parent), [null, 0, 0]);
      assert.deepEqual(file.messages[0].attachments, attachments);

      const usage = (await env.api.json("/api/usage")).data;
      const res = await importing([file]);
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.deepEqual(res.data, { chats: 1, messages: 3, filesLeft: 0 });
      const copy = await latest("Round trip");
      assert.notEqual(copy.id, id);
      assert.deepEqual(await exported(copy.id), file);

      const shown = (await env.api.json(`/api/chats/${copy.id}`)).data.messages;
      assert.equal(shown[1].versions.ids.length, 2);
      assert.ok(shown.every((m) => !m.copied), "it wasn't branched off another chat");
      const after = (await env.api.json("/api/usage")).data;
      assert.equal(after.totals.replies, usage.totals.replies, "replies written elsewhere aren't use of a model here");
      assert.equal((await env.api.json("/api/search?q=zanzibarfile")).data.hits.filter((h) => h.chatId === copy.id).length > 0, true, "it can be searched");

      // And it goes on like any other: the model gets the conversation and its files.
      await chat(env.api, { chatId: copy.id, content: "go on", model: MODEL });
      assert.equal((await exported(copy.id)).messages.length, 5);
      await remove(id, copy.id);
    });

    it("goes on with the engine it was written with if it is here, else with the one in use", async () => {
      await importing([simple({ title: "Known", engine: env.openaiEngine, model: "m" }), simple({ title: "Unknown", engine: "gone", model: "m" }), simple({ title: "Other app", model: "gpt-4o" })], { engine: "ollama", model: MODEL });
      const [known, unknown, other] = [await latest("Known"), await latest("Unknown"), await latest("Other app")];
      assert.deepEqual([known.engine, known.model], [env.openaiEngine, "m"]);
      assert.deepEqual([unknown.engine, unknown.model], ["ollama", MODEL]);
      assert.deepEqual([other.engine, other.model], ["ollama", MODEL]);
      assert.equal(known.updated_at, 2000, "it keeps its place in time");
      await remove(known.id, unknown.id, other.id);
    });

    it("comes in pieces when it is larger than a request may be", async () => {
      const long = "zażółć 🙂 ".repeat(1_300_000); // over 10 MB
      const text = JSON.stringify([simple({ title: "Large" }, { content: long })]);
      const PIECE = 999_999;
      let res;
      for (let piece = 0; piece * PIECE < text.length; piece++) {
        res = await send({ id: "large", piece, last: (piece + 1) * PIECE >= text.length, text: text.slice(piece * PIECE, (piece + 1) * PIECE) });
        assert.ok(res.status < 300, JSON.stringify(res.data));
      }
      assert.equal(res.status, 201);
      const { id } = await latest("Large");
      assert.equal((await exported(id)).messages[0].content, long);
      await remove(id);
      assert.equal((await send({ id: "a", piece: 1, last: true, text: "[]" })).status, 409, "a piece without the one before");
      await send({ id: "b", piece: 0, last: false, text: "[" });
      assert.equal((await send({ id: "c", piece: 1, last: true, text: "]" })).status, 409, "a piece of another import");
    });

    it("a bad file changes nothing, whatever is wrong with it", async () => {
      const before = env.db.counts();
      const good = simple();
      for (const [name, bad] of [
        ["not a chat", 5],
        ["no title", simple({ title: " " })],
        ["no messages", simple({ messages: [] })],
        ["a role that doesn't exist", simple({}, { role: "system" })],
        ["content that isn't text", simple({}, { content: { a: 1 } })],
        ["follows itself", simple({}, { parent: 0 })],
        ["follows a later message", simple({ messages: [{ ...good.messages[0], parent: 1 }, { ...good.messages[0], parent: 0 }] })],
        ["a last message that isn't there", simple({ leaf: 1 })],
        ["a date that isn't one", simple({ created_at: "yesterday" })],
        ["settings out of range", simple({ settings: { temperature: 50 } })],
      ]) {
        const res = await importing([good, bad]);
        assert.equal(res.status, 400, name);
        assert.match(res.data.error, /^Chat 2 can't be imported/, name);
      }
      for (const text of ["", "{", "{}", "[]", "null"]) assert.equal((await send({ id: "x", piece: 0, last: true, text })).status, 400, text);
      for (const body of [{}, { id: "x" }, { id: "x", piece: -1, text: "" }, { id: "x", piece: 0, text: 5 }]) assert.equal((await send(body)).status, 400);
      assert.deepEqual(env.db.counts(), before);
      for (const id of ["999999999", "abc"]) assert.equal((await env.api.json(`/api/chats/${id}/export`)).status, 404);
    });

    it("leaves out files that aren't what they say, and measures it can't show", async () => {
      const res = await importing([
        simple({
          title: "Files",
          messages: [
            { ...simple().messages[0], attachments: [{ name: "x.svg", type: "image/svg+xml", kind: "image", data: PNG }, { name: "../../ok.txt", type: "text/plain", kind: "text", data: "ok" }, null] },
            { parent: 0, role: "assistant", content: "r", created_at: 1, model: "bad\u0000name", stats: { tokens: "many" }, thinking: 5 },
          ],
        }),
      ]);
      assert.equal(res.status, 201);
      assert.equal(res.data.filesLeft, 2);
      const { id } = await latest("Files");
      const { messages } = await exported(id);
      assert.deepEqual(messages[0].attachments.map((a) => a.name), ["ok.txt"]);
      assert.deepEqual(messages[1], { parent: 0, role: "assistant", content: "r", created_at: 1 });
      await remove(id);
    });
  });
}
