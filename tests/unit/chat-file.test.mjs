// Chats as files (lib/chat-file.ts): what is written, and how other apps' exports are read. The samples follow the
// format Open WebUI documents, and for ChatGPT and Claude the descriptions of the tools that read their exports.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chatFileName, chatFileParts, chatMarkdown, readChatFile } from "../../lib/chat-file.ts";

const read = (data) => readChatFile(JSON.stringify(data));
// "who: text <- parent", with * on the last message of the branch on screen.
const shape = (chat) => chat.messages.map((m, i) => `${m.role === "user" ? "U" : "A"}: ${m.content} <- ${m.parent}${i === chat.leaf ? " *" : ""}`);

describe("Loam's own file", () => {
  const chat = {
    title: "Two  versions\nhere",
    created_at: 1,
    updated_at: 2,
    leaf: 2,
    messages: [
      { parent: null, role: "user", content: "Hi", created_at: 1, attachments: [{ name: "my_notes.txt", type: "text/plain", kind: "text", data: "x" }] },
      { parent: 0, role: "assistant", content: "First", created_at: 1, model: "a" },
      { parent: 0, role: "assistant", content: "Second", created_at: 1, model: "b", thinking: "hmm" },
    ],
  };
  it("comes back as it was written", () => {
    const back = readChatFile(chatFileParts([JSON.stringify(chat), JSON.stringify(chat)]).join(""));
    assert.deepEqual(back, { chats: [chat, chat], sources: ["Loam"], missing: 0, skipped: 0 });
  });
  it("a chat with nothing in it is left out, and can still be exported", () => {
    const empty = { ...chat, messages: [], leaf: -1 };
    assert.equal(chatMarkdown(empty), "# Two versions here\n");
    const back = readChatFile(chatFileParts([JSON.stringify(empty), JSON.stringify(chat)]).join(""));
    assert.deepEqual(back, { chats: [chat], sources: ["Loam"], missing: 0, skipped: 1 });
    assert.match(readChatFile(chatFileParts([JSON.stringify(empty)]).join("")).error, /no chats/);
  });
  it("is refused if a newer version wrote it", () => {
    assert.match(read({ format: "loam-chats", version: 2, chats: [chat] }).error, /newer version/);
  });
  it("as Markdown holds the conversation on screen", () => {
    assert.equal(chatMarkdown(chat), "# Two versions here\n\n## You\n\n*Attached: my\\_notes.txt*\n\nHi\n\n## b\n\nSecond\n");
  });
  it("is named after the chat, with nothing a path could be made of", () => {
    assert.equal(chatFileName("Perché no? ../../etc", "md"), "perché-no-etc.md");
    assert.equal(chatFileName("🙂", "json"), "chat.json");
  });
});

describe("Open WebUI", () => {
  const message = (id, parentId, role, content, more = {}) => [id, { id, parentId, childrenIds: [], role, content, timestamp: 1700000000, ...more }];
  it("reads the example of its documentation, and the older form", () => {
    const history = {
      currentId: "message-id-2",
      messages: Object.fromEntries([message("message-id-1", null, "user", "Hello, how are you?"), message("message-id-2", "message-id-1", "assistant", "I'm doing well, thank you!", { model: "qwen3.6:27b", done: true })]),
    };
    const { chats, sources } = read([{ chat: { title: "My Conversation", models: ["qwen3.6:27b"], history }, meta: { tags: ["greeting"] }, pinned: false, folder_id: null, created_at: 1700000000, updated_at: 1700000005 }]);
    assert.deepEqual(sources, ["Open WebUI"]);
    assert.equal(chats[0].title, "My Conversation");
    assert.equal(chats[0].model, "qwen3.6:27b");
    assert.equal(chats[0].created_at, 1700000000000);
    assert.equal(chats[0].updated_at, 1700000005000);
    assert.deepEqual(shape(chats[0]), ["U: Hello, how are you? <- null", "A: I'm doing well, thank you! <- 0 *"]);

    const older = read([{ title: "Quick Chat", history }]);
    assert.equal(older.chats[0].title, "Quick Chat");
    assert.equal(older.chats[0].messages.length, 2);
  });
  it("keeps versions, and takes the reasoning out of the reply", () => {
    const { chats } = read([
      {
        chat: {
          title: "V",
          history: {
            currentId: "a1",
            messages: Object.fromEntries([
              message("u", null, "user", "Q"),
              message("a2", "u", "assistant", "later", { timestamp: 1700000009 }),
              message("a1", "u", "assistant", '<details type="reasoning" done="true" duration="3">\n<summary>Thought for 3 seconds</summary>\n> is 1 &lt; 2?\n> yes\n</details>\nearlier', { timestamp: 1700000001 }),
            ]),
          },
        },
      },
    ]);
    assert.deepEqual(shape(chats[0]), ["U: Q <- null", "A: earlier <- 0 *", "A: later <- 0"]);
    assert.equal(chats[0].messages[1].thinking, "is 1 < 2?\nyes");
  });
});

describe("ChatGPT", () => {
  const node = (id, parent, role, parts, more = {}) => [id, { id, parent, children: [], message: role && { id, author: { role }, create_time: 1699564800.5, content: { content_type: "text", parts }, metadata: {}, recipient: "all", ...more } }];
  const chat = (nodes, current_node) => ({ title: "T", create_time: 1699564800.1, update_time: 1699568400, mapping: Object.fromEntries(nodes), current_node });

  it("keeps what was said, as one reply where tools came in between", () => {
    const { chats, sources, missing } = read([
      chat(
        [
          node("root", null, null),
          node("sys", "root", "system", [""]),
          node("ctx", "sys", "user", ["about me"], { metadata: { is_visually_hidden_from_conversation: true } }),
          node("u", "ctx", "user", [{ content_type: "image_asset_pointer", asset_pointer: "file-service://file-1" }, "What is it?"], { content: { content_type: "multimodal_text", parts: [{ asset_pointer: "file-service://file-1" }, "What is it?"] } }),
          node("a1", "u", "assistant", ["Let me look."], { metadata: { model_slug: "gpt-4o" } }),
          node("call", "a1", "assistant", ["search()"], { recipient: "web.run" }),
          node("tool", "call", "tool", ["results"]),
          node("a2", "tool", "assistant", ["A cat\uE200cite\uE202turn0\uE201."], { metadata: { model_slug: "gpt-4o" } }),
        ],
        "a2",
      ),
    ]);
    assert.deepEqual(sources, ["ChatGPT"]);
    assert.equal(missing, 1);
    assert.deepEqual(shape(chats[0]), ["U: What is it? <- null", "A: Let me look.\n\nA cat. <- 0 *"]);
    assert.equal(chats[0].messages[1].model, "gpt-4o");
    assert.equal(chats[0].messages[0].created_at, 1699564800500);
  });
  it("keeps edits and regenerated replies as versions, and the branch on screen", () => {
    const { chats } = read([
      chat([node("root", null, null), node("u1", "root", "user", ["one"]), node("a1", "u1", "assistant", ["r1"]), node("a1b", "u1", "assistant", ["r1b"]), node("u2", "root", "user", ["two"]), node("a2", "u2", "assistant", ["r2"])], "a1"),
    ]);
    assert.deepEqual(shape(chats[0]), ["U: one <- null", "A: r1 <- 0 *", "A: r1b <- 0", "U: two <- null", "A: r2 <- 3"]);
  });
  it("two ways a reply went on after its beginning are two versions of it", () => {
    const { chats } = read([chat([node("u", null, "user", ["q"]), node("a", "u", "assistant", ["start"]), node("b", "a", "assistant", ["x"]), node("c", "a", "assistant", ["y"])], "b")]);
    assert.deepEqual(shape(chats[0]), ["U: q <- null", "A: start\n\nx <- 0 *", "A: start\n\ny <- 0"]);
  });
  it("a beginning that was answered stays, next to the version that went on", () => {
    const { chats } = read([chat([node("u", null, "user", ["q"]), node("a", "u", "assistant", ["start"]), node("b", "a", "assistant", ["x"]), node("v", "a", "user", ["and?"])], "v")]);
    assert.deepEqual(shape(chats[0]), ["U: q <- null", "A: start <- 0", "A: start\n\nx <- 0", "U: and? <- 1 *"]);
  });
  it("skips what isn't a chat, and survives broken links", () => {
    const { chats, skipped } = read([
      { id: "folder", name: "A project" },
      chat([node("root", null, null)], "root"),
      chat([node("a", "gone", "user", ["alone"]), node("x", "y", "user", ["circle"]), node("y", "x", "assistant", ["circle"])], "nowhere"),
    ]);
    assert.equal(skipped, 2);
    assert.deepEqual(chats.map(shape), [["U: alone <- null *"]]);
  });
});

describe("Claude", () => {
  it("reads messages in order, their reasoning and the text of their documents", () => {
    const { chats, sources, missing } = read([
      {
        uuid: "c",
        name: "",
        created_at: "2024-01-15T10:30:00.000Z",
        updated_at: "2024-01-15T11:45:00.000Z",
        chat_messages: [
          { uuid: "1", text: "Sum it up", sender: "human", created_at: "2024-01-15T10:30:00.000Z", attachments: [{ file_name: "a.txt", extracted_content: "long text" }], files: [{ file_name: "photo.png" }] },
          { uuid: "2", text: "flat", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "Done." }, { type: "tool_use", name: "x", input: {} }, { type: "text", text: "Really." }], sender: "assistant", created_at: "2024-01-15T10:30:15.000Z" },
        ],
      },
    ]);
    assert.deepEqual(sources, ["Claude"]);
    assert.equal(missing, 1);
    assert.equal(chats[0].title, "Sum it up");
    assert.deepEqual(shape(chats[0]), ["U: Sum it up <- null", "A: Done.\n\nReally. <- 0 *"]);
    assert.equal(chats[0].messages[1].thinking, "hmm");
    assert.deepEqual(chats[0].messages[0].attachments, [{ name: "a.txt", type: "text/plain", kind: "text", data: "long text" }]);
    assert.equal(chats[0].created_at, Date.parse("2024-01-15T10:30:00.000Z"));
  });
  it("follows the links between messages where there are", () => {
    const m = (uuid, parent_message_uuid, sender, text) => ({ uuid, parent_message_uuid, sender, text, created_at: "2024-01-15T10:30:00.000Z" });
    const { chats } = read([{ uuid: "c", name: "N", chat_messages: [m("1", "none", "human", "q"), m("2", "1", "assistant", "a"), m("3", "1", "assistant", "b")] }]);
    assert.deepEqual(shape(chats[0]), ["U: q <- null", "A: a <- 0", "A: b <- 0 *"]);
  });
});

it("says why a file can't be read", () => {
  assert.match(readChatFile("hello").error, /isn't a JSON file/);
  for (const data of [{ user: 1 }, [], [1, null], "x", null, [{ mapping: 5 }]]) assert.match(read(data).error, /doesn't know this kind/);
  assert.match(read([{ uuid: "c", chat_messages: [] }]).error, /empty/);
});

it("a very long chat is read without running out of stack", () => {
  const mapping = Object.fromEntries(Array.from({ length: 30_000 }, (_, i) => [`${i}`, { parent: i ? `${i - 1}` : null, message: { author: { role: i % 2 ? "assistant" : "user" }, content: { content_type: "text", parts: ["x"] } } }]));
  assert.equal(read([{ mapping, current_node: "29999" }]).chats[0].leaf, 29_999);
});
