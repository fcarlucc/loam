// App-wide settings, usage dashboard, benchmark and the side-by-side comparison.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { chat, readEvents, readLines } from "../helpers/http.mjs";

const MODEL = "fake:latest";

export function settingsSuite(env) {
  describe("settings, usage, benchmark and compare", () => {
    it("defaults for new chats and keep-alive are validated and saved", async () => {
      let res = await env.api.json("/api/settings");
      assert.equal(res.status, 200);
      assert.deepEqual(res.data, { defaults: {}, keepAlive: 300 });

      res = await env.api.json("/api/settings", { method: "PUT", body: { defaults: { system: "  Hi  ", temperature: 0.555 } } });
      assert.equal(res.status, 200);
      assert.deepEqual(res.data, { defaults: { system: "Hi", temperature: 0.56 }, keepAlive: 300 });

      res = await env.api.json("/api/settings", { method: "PUT", body: { defaults: { think: "low" } } });
      assert.deepEqual(res.data.defaults, { think: "low" }, "reasoning can be a default for new chats");

      for (const [name, body] of [
        ["bad reasoning", { defaults: { think: "sometimes" } }],
        ["bad temperature", { defaults: { temperature: 3 } }],
        ["bad context", { defaults: { contextLength: 100 } }],
        ["unknown keep-alive", { keepAlive: 123 }],
        ["keep-alive as string", { keepAlive: "60" }],
        ["nothing", {}],
      ]) {
        res = await env.api.json("/api/settings", { method: "PUT", body });
        assert.equal(res.status, 400, `${name}: got ${res.status}`);
      }

      // "Until Ollama stops" reaches Ollama as keep_alive -1 and shows as a far-away unload time.
      res = await env.api.json("/api/settings", { method: "PUT", body: { keepAlive: -1 } });
      assert.equal(res.data.keepAlive, -1);
      const r = await chat(env.api, { chatId: null, content: "stay", model: MODEL });
      assert.equal(env.ollama.lastChat().body.keep_alive, -1);
      const loaded = (await env.api.json("/api/ollama/ps")).data.models.find((m) => m.name === MODEL);
      assert.ok(new Date(loaded.expiresAt).getTime() - Date.now() > 365 * 24 * 3600 * 1000);
      await env.api.delete(`/api/chats/${r.id}`);

      res = await env.api.json("/api/settings", { method: "PUT", body: { defaults: {}, keepAlive: 300 } });
      assert.deepEqual(res.data, { defaults: {}, keepAlive: 300 });
    });

    it("compare streams an answer with the default settings and saves nothing", async () => {
      await env.api.put("/api/settings", { defaults: { system: "Compare mode", temperature: 0.1 } });
      const before = env.db.counts();
      const res = await env.api.post("/api/compare", { model: MODEL, content: "  Which is better?  " });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("x-chat-id"), null);
      const out = await readEvents(res);
      assert.equal(out.types.at(-1), "done");
      assert.equal(out.text, "Echo: Which is better? :: users=Which is better? :: system=Compare mode");
      assert.ok(out.stats.tokens > 0);
      assert.deepEqual(env.ollama.lastChat().body.options, { temperature: 0.1 });
      assert.deepEqual(env.db.counts(), before, "compare must not save anything");

      // A reasoning model's thoughts come too, before the answer, so the page can say it is thinking.
      const thought = await readEvents(await env.api.post("/api/compare", { model: "thinker:latest", content: "Why?" }));
      assert.equal(thought.thinking, "Thinking about: Why?");
      assert.ok(thought.types.indexOf("thinking") < thought.types.indexOf("delta"), "thoughts come before the answer");
      assert.deepEqual(env.db.counts(), before, "compare must not save anything");

      for (const [name, body, status] of [
        ["bad model", { model: "bad name!", content: "x" }, 400],
        ["no model", { content: "x" }, 400],
        ["empty prompt", { model: MODEL, content: "  " }, 400],
        ["prompt too long", { model: MODEL, content: "x".repeat(20001) }, 400],
        ["unknown model", { model: "missing:1b", content: "x" }, 502],
      ]) {
        const r = await env.api.json("/api/compare", { method: "POST", body });
        assert.equal(r.status, status, `${name}: got ${r.status}`);
      }
      await env.api.put("/api/settings", { defaults: {} });
    });

    it("reports this computer's chip, memory, system and graphics card", async () => {
      const { status, data } = await env.api.json("/api/system");
      assert.equal(status, 200);
      assert.equal(data.platform, process.platform);
      assert.equal(data.arch, process.arch);
      // Whether there is a card depends on the machine; a Mac never reports one (its memory is shared).
      assert.ok(data.gpu === null || (data.gpu.memoryBytes >= 2 * 1024 ** 3 && (data.gpu.name === null || typeof data.gpu.name === "string")));
      if (process.platform === "darwin") assert.equal(data.gpu, null);
      assert.ok(data.memoryBytes > 1024 ** 3);
      assert.ok(data.chip === null || (typeof data.chip === "string" && data.chip !== "" && data.chip !== "unknown"));
    });

    it("usage totals match the database", async () => {
      const a = await chat(env.api, { chatId: null, content: "usage one", model: MODEL });
      await chat(env.api, { chatId: a.id, content: "usage two", model: MODEL });
      const { status, data } = await env.api.json("/api/usage");
      assert.equal(status, 200);
      const db = env.db.raw;
      const expected = db
        .prepare(
          `SELECT (SELECT count(*) FROM chats) AS chats,
                  count(*) FILTER (WHERE role = 'user') AS sent,
                  count(*) FILTER (WHERE role = 'assistant') AS replies,
                  coalesce(sum(json_extract(stats, '$.tokens')), 0) AS tokens
             FROM messages WHERE copied = 0`, // messages copied into a branched chat count once
        )
        .get();
      assert.equal(data.totals.chats, expected.chats);
      assert.equal(data.totals.sent, expected.sent);
      assert.equal(data.totals.replies, expected.replies);
      assert.equal(data.totals.tokens, expected.tokens);
      assert.ok(data.totals.generatingMs > 0);

      const today = new Date();
      const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const todayRow = data.daily.find((d) => d.day === day);
      assert.ok(todayRow && todayRow.replies >= 2, `today's replies: ${JSON.stringify(data.daily)}`);

      const perModel = data.models.find((m) => m.model === MODEL);
      assert.ok(perModel.replies >= 2);
      assert.equal(perModel.avgTokensPerSecond, 50);
      assert.equal(data.models.reduce((n, m) => n + m.replies, 0), expected.replies);
      await env.api.delete(`/api/chats/${a.id}`);
    });

    it("waits for another copy of the app that is writing, instead of failing", async () => {
      const other = new DatabaseSync(env.app.dbPath);
      other.exec("BEGIN IMMEDIATE");
      const freed = setTimeout(() => other.exec("COMMIT"), 700);
      try {
        const { keepAlive } = (await env.api.json("/api/settings")).data;
        assert.equal((await env.api.json("/api/settings", { method: "PUT", body: { keepAlive } })).status, 200);
      } finally {
        clearTimeout(freed);
        other.close();
      }
    });

    it("lists every benchmark run, not only the last ones", async () => {
      const other = new DatabaseSync(env.app.dbPath);
      const add = other.prepare("INSERT INTO benchmarks (engine, model, created_at, cold, tokens, tokens_per_second, prompt_per_second, load_ms, total_ms) VALUES ('ollama', ?, 1, 0, 1, 1, 1, 0, 1)");
      for (let i = 0; i < 60; i++) add.run(i ? "often:1b" : "once:1b");
      other.close();
      const { results } = (await env.api.json("/api/benchmark")).data;
      assert.equal(results.length, 60);
      assert.equal(results.at(-1).model, "once:1b");
      await env.api.json("/api/benchmark", { method: "DELETE" });
    });

    it("keeps the votes of the blind comparison only if asked to, and never the question", async () => {
      const a = { engine: "ollama", model: MODEL };
      const b = { engine: "ollama", model: "thinker:latest" };
      const post = (body) => env.api.json("/api/arena/votes", { method: "POST", body });
      assert.deepEqual((await env.api.json("/api/arena/votes")).data, { keep: false, votes: [] });
      assert.deepEqual((await post({ a, b, vote: "a" })).data.votes, [], "off: nothing is written");

      assert.equal((await env.api.json("/api/arena/votes", { method: "PUT", body: { keep: true } })).data.keep, true);
      const kept = (await post({ a: { ...a, note: "secret" }, b, vote: "bad", question: "secret" })).data.votes;
      assert.equal(kept.length, 1);
      assert.deepEqual({ a: kept[0].a, b: kept[0].b, vote: kept[0].vote }, { a, b, vote: "bad" });
      assert.ok(!JSON.stringify(kept).includes("secret"));

      for (const body of [{ a, b }, { a, b, vote: "c" }, { a, vote: "a" }, { a: { engine: "ollama", model: "bad\nname" }, b, vote: "a" }, { a: { engine: "../x", model: MODEL }, b, vote: "a" }, { a: null, b, vote: "a" }]) {
        assert.equal((await post(body)).status, 400, JSON.stringify(body));
      }
      assert.equal((await env.api.json("/api/arena/votes", { method: "PUT", body: { keep: "yes" } })).status, 400);
      // Turned off, what was kept stays until it is deleted.
      assert.equal((await env.api.json("/api/arena/votes", { method: "PUT", body: { keep: false } })).data.votes.length, 1);
      assert.deepEqual((await env.api.json("/api/arena/votes", { method: "DELETE" })).data, { keep: false, votes: [] });
    });

    it("makes a chat of an answer of a comparison, with its model and figures", async () => {
      const stats = { tokens: 3, tokensPerSecond: 50, promptTokens: 9, loadMs: 1, totalMs: 100, contextUsed: 12, injected: "x" };
      const go = (body) => env.api.json("/api/arena/continue", { method: "POST", body: { engine: "ollama", model: MODEL, prompt: " Why is soil dark? ", text: "Humus.", stats, ...body } });
      const res = await go({ thinking: "hm" });
      assert.equal(res.status, 200);
      const { chat } = res.data;
      assert.equal(chat.title, "Why is soil dark?");
      assert.equal(chat.model, MODEL);
      const { messages } = (await env.api.json(`/api/chats/${chat.id}`)).data;
      assert.deepEqual(messages.map((m) => [m.role, m.content]), [["user", "Why is soil dark?"], ["assistant", "Humus."]]);
      assert.equal(messages[1].thinking, "hm");
      assert.equal(messages[1].stats.tokens, 3);
      assert.equal(messages[1].stats.injected, undefined);

      const before = env.db.counts();
      for (const body of [{ prompt: "" }, { text: " " }, { model: "bad name!" }, { thinking: 3 }]) assert.equal((await go(body)).status, 400, JSON.stringify(body));
      assert.equal((await go({ engine: "nope" })).status, 404);
      assert.deepEqual(env.db.counts(), before, "a refusal writes nothing");
      // Figures that make no sense are left out, not kept.
      const odd = (await go({ stats: { ...stats, tokens: -1 } })).data.chat;
      assert.equal((await env.api.json(`/api/chats/${odd.id}`)).data.messages[1].stats ?? null, null);
      for (const id of [chat.id, odd.id]) await env.api.json(`/api/chats/${id}`, { method: "DELETE" });
    });

    it("benchmarks a model with fixed settings, warm or cold", async () => {
      let res = await env.api.json("/api/benchmark");
      assert.equal(res.status, 200);
      assert.deepEqual(res.data.results, []);
      assert.ok(typeof res.data.prompt === "string" && res.data.prompt.length > 10);

      const seen = env.ollama.requests.length;
      res = await env.api.json("/api/benchmark", { method: "POST", body: { model: MODEL } });
      assert.equal(res.status, 200);
      const { result } = res.data;
      assert.equal(result.model, MODEL);
      assert.equal(result.cold, false);
      assert.ok(result.tokens > 0 && result.tokensPerSecond > 0 && result.promptPerSecond > 0 && result.totalMs > 0);
      // What is asked about the engine and the model comes after the runs.
      const work = (n) => env.ollama.since(n).filter((r) => ["/api/chat", "/api/generate"].includes(r.path));
      const sent = work(seen);
      assert.deepEqual(
        sent.map((r) => `${r.method} ${r.path}`),
        ["POST /api/chat"],
      );
      assert.equal(sent[0].body.stream, true, "streamed, to time the first token");
      assert.deepEqual(sent[0].body.options, { temperature: 0, seed: 42, num_predict: 300 });

      const seen2 = env.ollama.requests.length;
      res = await env.api.json("/api/benchmark", { method: "POST", body: { model: MODEL, cold: true } });
      assert.equal(res.status, 200);
      assert.equal(res.data.result.cold, true);
      const cold = work(seen2);
      assert.deepEqual(
        cold.map((r) => `${r.method} ${r.path}`),
        ["POST /api/generate", "POST /api/chat"],
        "a cold run unloads the model first",
      );
      assert.equal(cold[0].body.keep_alive, 0);
      // The same question every time, after a first line whose number changes: or the engine wouldn't read it
      // again, and the reading speed would be that of a prompt it skipped.
      const [first, second] = [sent[0], cold[1]].map((r) => r.body.messages.at(-1).content.split("\n"));
      for (const [line] of [first, second]) assert.match(line, /^Run [1-9]\d\d\.$/);
      assert.notEqual(first[0][4], second[0][4], "from its first digit on");
      const now = (await env.api.json("/api/benchmark")).data;
      assert.equal(first[1], now.prompt, "what the page declares is what the model is asked");
      assert.equal(first[1], second[1]);
      assert.equal(now.protocol, 2);
      assert.ok(now.results.every((r) => r.protocol === 2));

      res = await env.api.json("/api/benchmark");
      assert.equal(res.data.results.length, 2);
      assert.equal(res.data.results[0].cold, true, "newest first");
      assert.equal((await env.api.json("/api/benchmark", { method: "POST", body: { model: "missing:1b" } })).status, 502);
      assert.equal((await env.api.json("/api/benchmark", { method: "POST", body: { model: "bad name!" } })).status, 400);

      res = await env.api.json("/api/benchmark", { method: "DELETE" });
      assert.deepEqual(res.data, { ok: true });
      assert.deepEqual((await env.api.json("/api/benchmark")).data.results, []);
    });

    it("a benchmark with a mode streams its progress and saves the medians with everything behind them", async () => {
      const seen = env.ollama.requests.length;
      const res = await env.api.post("/api/benchmark", { model: MODEL, mode: "extended", cold: true });
      assert.equal(res.status, 200);
      const events = await readLines(res);
      assert.deepEqual(events[0], { type: "progress", done: 0, total: 8, kind: "short", phase: "unloading" });
      assert.deepEqual(events.filter((e) => e.type === "progress" && e.phase === "running").map((e) => `${e.done} ${e.kind}`), [
        "0 short", "1 short", "2 short", "3 short", "4 short", "5 long", "6 long", "7 long",
      ]);
      assert.equal(events.filter((e) => e.type === "run").length, 8);
      const { result } = events.at(-1);
      const { details } = result;
      assert.deepEqual(details.planned, { short: 5, long: 3 });
      assert.deepEqual([details.failed, details.runs.length], [0, 8]);
      assert.deepEqual(details.generation, { median: 50, min: 50, max: 50, count: 5 });
      assert.equal(details.firstToken.count, 4, "the cold run is left out");
      assert.equal(details.longReading.count, 3);
      assert.ok(details.longReading.median > details.reading.median);
      assert.equal(details.loadMs, 50);
      assert.deepEqual(details.engine, { name: "Ollama", kind: "ollama", version: "0.0.0-fake" });
      assert.deepEqual(details.model, { parameters: "1B", quantization: "Q4_0", contextLength: 8192 });
      assert.ok(details.hardware.memoryBytes > 0 && /^\d+\.\d+\.\d+/.test(details.loam));
      const chats = env.ollama.since(seen).filter((r) => r.path === "/api/chat");
      assert.equal(new Set(chats.map((r) => r.body.messages[0].content.split("\n")[0])).size, 8, "every run has its own first line");
      for (const r of chats) assert.deepEqual(r.body.options, { temperature: 0, seed: 42, num_predict: 300 });
      const [saved] = (await env.api.json("/api/benchmark")).data.results;
      assert.deepEqual(saved.details, details);
      assert.equal((await env.api.json("/api/benchmark", { method: "POST", body: { model: MODEL, mode: "forever" } })).status, 400);
      await env.api.json("/api/benchmark", { method: "DELETE" });
    });

    it("the tokens the engine reused don't count as read", async () => {
      const bench = async () => (await env.api.json("/api/benchmark", { method: "POST", body: { model: MODEL } })).data.result;
      const whole = await bench();
      env.ollama.reuse(10);
      const reused = await bench();
      env.ollama.reuse(0);
      const [{ promptTokens }] = reused.details.runs;
      assert.equal(promptTokens, whole.details.runs[0].promptTokens, "the prompt is as long as before");
      // The fake takes 100 ms to read, whatever the prompt.
      assert.equal(whole.promptPerSecond, promptTokens * 10);
      assert.equal(reused.promptPerSecond, (promptTokens - 10) * 10);
      await env.api.json("/api/benchmark", { method: "DELETE" });
    });

    it("a failed run is counted and the others go on; two in a row end the benchmark", async () => {
      const bench = async (mode, failures) => {
        env.ollama.failNext(failures);
        const events = await readLines(await env.api.post("/api/benchmark", { model: MODEL, mode }));
        env.ollama.failNext([]);
        return events.at(-1);
      };
      const one = await bench("standard", [false, true]);
      assert.deepEqual([one.type, one.warning, one.result.details.failed, one.result.details.runs.length], ["done", undefined, 1, 4]);
      const long = await bench("extended", [false, false, false, false, false, true, true]);
      assert.deepEqual([long.type, long.result.details.failed, long.result.details.runs.length, long.result.details.longReading], ["done", 2, 5, null]);
      assert.match(long.warning, /two failed runs: the fake model fell over/);
      const seen = env.ollama.chats().length;
      assert.deepEqual(await bench("standard", [true, true]), { type: "error", message: "the fake model fell over" });
      assert.equal(env.ollama.chats().length - seen, 2, "no third try");
      assert.equal((await env.api.json("/api/benchmark")).data.results.length, 2, "nothing saved without a valid run");
      await env.api.json("/api/benchmark", { method: "DELETE" });
    });

    it("a reply that can't be read is said in plain words", async () => {
      const events = await readLines(await env.api.post("/api/benchmark", { model: "garbled:latest", mode: "standard" }));
      assert.deepEqual(events.at(-1), { type: "error", message: "Ollama sent a reply the app can't read." });
    });

    it("stopping a benchmark stops the engine at once and saves nothing", async () => {
      const controller = new AbortController();
      const seen = env.ollama.chats().length;
      const res = await env.api.post("/api/benchmark", { model: "slow:latest", mode: "standard" }, { signal: controller.signal });
      const reader = res.body.getReader();
      await reader.read();
      while (!(env.ollama.chats().length > seen && env.ollama.lastChat().chunks > 2)) await new Promise((r) => setTimeout(r, 20));
      controller.abort();
      await reader.read().catch(() => {});
      for (let i = 0; i < 50 && !env.ollama.lastChat().aborted; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(env.ollama.lastChat().aborted, true);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(env.ollama.chats().length - seen, 1, "no other run starts");
      assert.deepEqual((await env.api.json("/api/benchmark")).data.results, []);
    });
  });
}
