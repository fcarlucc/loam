#!/usr/bin/env node
// Takes the README's screenshots and its short demo from the real app, talking to real models.
//
//   node scripts/showcase.mjs <model> <another model>      e.g.  node scripts/showcase.mjs llama3.2:3b qwen3.5:2b
//   node scripts/showcase.mjs --rehearsal <folder> <model> <another model>
//
// The second model should be one that reasons, for the chat screenshot. Both must be installed in Ollama, and be in
// Loam's catalog with a download of 5 GB at most, for the pictures of Discover.
//
// It starts its own copy of the app, on its own port and on a throwaway data folder that is deleted at the end:
// your chats are never opened, and nothing shown is made up. The replies, the speeds and the benchmark are
// whatever the two models do on this computer during the run (a few minutes). What is staged is this, and only this:
//   - the prompts;
//   - the vote in the blind comparison: the script always presses "A is better", whatever the answers are;
//   - the dates of three chats, moved back so that the chat list shows its date groups;
//   - the page is told of these two models only, whatever else is installed;
//   - the context length is set to 8,192 tokens, instead of the one Ollama picks from the computer's memory.
// In the demo the waits are cut (a model loading, most of the blind comparison, the benchmark running); nothing is
// sped up: the text arrives at its real speed.
//
// The pictures are public, so they don't say which computer they were taken on. The line where the app names it
// (chip and memory) is left out of them, and the run stops if it is still in sight anywhere, the benchmark card
// included. Discover is shown with its smallest models only: which of the large ones fit would tell the memory.
//
// --rehearsal tries the script without Ollama: a stand-in answers (the one of the tests), and everything is written
// to that folder. Its speeds are invented, so it refuses to write in docs/.
//
// Writes docs/screenshots/*-{dark,light}.png and docs/demo.gif. The pictures now in docs/ come from two runs of the same day: the
// chat (and the social preview, which shows it) from the second.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DOCS = join(ROOT, "docs");
const args = process.argv.slice(2);
const rehearsal = args[0] === "--rehearsal" ? args.splice(0, 2)[1] : null;
const [quickModel, reasoningModel] = args;
if (!quickModel || !reasoningModel || rehearsal === undefined) {
  console.error("Usage: node scripts/showcase.mjs [--rehearsal <folder>] <model> <another model, one that reasons>");
  process.exit(1);
}
const OUT = rehearsal ? resolve(rehearsal) : DOCS;
if (rehearsal && !relative(DOCS, OUT).startsWith("..")) {
  console.error("A rehearsal's speeds are invented: choose a folder outside docs/.");
  process.exit(1);
}
const SHOTS = join(OUT, "screenshots");
const SMALL_GB = 5; // the "Up to 5 GB" of Discover
const CATALOG = JSON.parse(readFileSync(join(ROOT, "lib", "catalog.json"), "utf8")).models;
for (const model of [quickModel, reasoningModel]) {
  if (!CATALOG.some((m) => m.name === model && m.sizeGb <= SMALL_GB)) {
    console.error(`${model} isn't in lib/catalog.json, or is over ${SMALL_GB} GB: Discover couldn't show it.`);
    process.exit(1);
  }
}

const VIEWPORT = { width: 1200, height: 750 };
const DEMO_WIDTH = 1000;
const MINUTES = 60_000;
const log = (message) => console.log(`[showcase] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CHATS = [
  "Rust or Go for a small command-line tool? Answer in three sentences.",
  "Write a regular expression for Italian VAT numbers and explain it in two lines.",
  "Plan three days in Lisbon in spring: one line per day.",
];
const DEMO_PROMPT = "In one sentence: why run an AI model on my own computer?";
const COMPARE_PROMPT = "Explain recursion to a ten-year-old in two sentences.";
const BLIND_PROMPT = "Why is the sky blue? Answer in two short sentences.";
const CHAT_PROMPT =
  "Put my day in a table with time, what and where, in order: design review at 11:00 in room 2, stand-up at 9:30 online, gym at 18:15, lunch with Sam at 13:00 at the market.";

// --- The app, on a throwaway data folder -------------------------------------------------------------------

async function freePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// The tests' stand-in for Ollama, taught the two models, and a third that must never be seen.
async function fakeOllama() {
  const { startFakeOllama } = await import("../tests/e2e/helpers/fake-ollama.mjs");
  const fake = await startFakeOllama();
  fake.installed.clear();
  fake.installed.set("unseen:70b", { size: 40_000_000_000 });
  fake.installed.set(quickModel, { size: 2_000_000_000, wordMs: 40 });
  fake.installed.set(reasoningModel, { size: 2_700_000_000, thinks: true, thinkMs: 60, wordMs: 40 });
  return fake;
}

const fake = rehearsal ? await fakeOllama() : null;
const dataDir = mkdtempSync(join(tmpdir(), "loam-showcase-"));
const port = await freePort();
const url = `http://127.0.0.1:${port}`;
// Both names of the setting, so that this also holds on a version that only knows the older one.
const app = spawn(process.execPath, ["scripts/dev.mjs", ...(fake ? ["--no-ollama"] : [])], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(port), LOAM_DATA_DIR: dataDir, OLLAMA_WRAP_DATA_DIR: dataDir, ...(fake ? { OLLAMA_HOST_URL: fake.url } : {}) },
  stdio: ["ignore", "ignore", "inherit"],
});
let browser;
async function stop(code) {
  await browser?.close().catch(() => {});
  if (app.exitCode === null) {
    app.kill("SIGINT"); // the launcher stops what it started, Ollama included
    await Promise.race([once(app, "exit"), sleep(30_000)]);
  }
  await fake?.close();
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void stop(130));

async function waitForApp() {
  for (let i = 0; i < 240; i++) {
    if (app.exitCode !== null) throw new Error("the app stopped while starting");
    try {
      const res = await fetch(`${url}/api/models`);
      const engines = res.ok ? (await res.json()).engines : [];
      const models = engines.find((e) => e.builtin && e.online)?.models;
      if (models) return models;
    } catch {}
    await sleep(500);
  }
  throw new Error("the app did not start");
}

// --- What must not be in a picture ----------------------------------------------------------------------------

// This computer's chip, memory and graphics card, in the words the app uses for them, and who uses it.
let computer = [];
async function learnComputer() {
  const { chip, memoryBytes, gpu } = await (await fetch(`${url}/api/system`)).json();
  const gb = Math.round(memoryBytes / 1024 ** 3);
  computer = [chip, `${gb} GB of memory`, `${gb} GB memory`, gpu?.name].filter(Boolean);
}
const PERSON = [homedir(), hostname(), hostname().split(".")[0], userInfo().username].filter((word) => word.length > 2);

// Hides the line that names the computer, then checks that nothing else on the page does, the picture of the
// benchmark card included, and that no large model says whether it fits.
async function hideComputer() {
  const problem = await page.evaluate(
    ({ computer, person, smallGb }) => {
      const has = (text, words) => words.some((word) => text?.toLowerCase().includes(word.toLowerCase()));
      // The innermost elements that say it: an element's text can be split in several nodes.
      for (const el of document.body.querySelectorAll("*")) {
        if (has(el.textContent, computer) && ![...el.children].some((child) => has(child.textContent, computer))) el.style.visibility = "hidden";
      }
      const seen = document.body.innerText; // innerText leaves out what is hidden
      if (has(seen, computer)) return "this computer's chip or memory would be in the picture";
      if (has(seen, person)) return "the name of the user, of the computer or of the home folder would be in the picture";
      for (const img of document.images) {
        // The card is a picture of its own: what it says is read from its source, without the fonts.
        const drawn = img.src.startsWith("data:image/svg") ? decodeURIComponent(img.src).replace(/base64,[\w+/=]+/g, "") : "";
        if (has(`${img.alt} ${drawn}`, [...computer, ...person])) return "the benchmark card would name this computer";
      }
      for (const badge of document.querySelectorAll('[title^="An estimate from the model"]')) {
        const size = /([\d.]+) GB to download/.exec(badge.closest("li")?.innerText ?? "");
        if (!size || Number(size[1]) > smallGb) return "how a large model fits would tell this computer's memory";
      }
      return null;
    },
    { computer, person: PERSON, smallGb: SMALL_GB },
  );
  if (problem) throw new Error(problem);
}

// --- The demo: frames with how long each stays on screen -------------------------------------------------------

const frames = [];
let page;
async function frame(ms) {
  await hideComputer();
  frames.push({ png: await page.screenshot({ scale: "css" }), ms });
}
// Frames for as long as `busy()` says so, each shown for as long as it really took to come.
async function record(busy, { every = 110, cap = 400 } = {}) {
  let last = Date.now();
  while (await busy()) {
    await sleep(every);
    const now = Date.now();
    await frame(Math.min(cap, now - last));
    last = now;
  }
}
// Types like a person would, a few letters per frame.
async function type(field, text) {
  for (let i = 0; i < text.length; i += 4) {
    await field.pressSequentially(text.slice(i, i + 4));
    await frame(60);
  }
}

// --- The screenshots -------------------------------------------------------------------------------------------

// Written again by sharp, which leaves any metadata out. In full colour: with a palette the small green dot turns grey.
const savePicture = (name, picture) => sharp(picture).png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(join(SHOTS, name));

async function shoot(name, prepare = async () => {}) {
  for (const theme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: theme });
    await prepare();
    await sleep(350);
    await hideComputer();
    await savePicture(`${name}-${theme}.png`, await page.screenshot());
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(350);
  log(`${name}: saved`);
}

// --- The app's controls ------------------------------------------------------------------------------------

const button = (name) => page.getByRole("button", { name, exact: true });
const composer = () => page.getByRole("textbox", { name: "Message" });
const stopButton = () => page.getByRole("button", { name: "Stop generating" });
const replies = () => page.getByTestId("assistant-message");
const chatWith = (model) => button(`Chat with ${CATALOG.find((m) => m.name === model).label}`);

// aria-pressed: an entry of the list, not the button that opens it, which has the same name if it is chosen already.
// Never in a picture: the list says of every model, the large ones too, how it fits this computer.
async function chooseModel(name) {
  await page.getByTitle("Choose model").click();
  await page.locator("button[aria-pressed]").and(button(name)).click();
}

// Discover, with its smallest models only: see the top of this file.
async function openDiscover() {
  await button("Discover models").click();
  await page.getByLabel("Download size").selectOption({ label: `Up to ${SMALL_GB} GB` });
  await chatWith(quickModel).waitFor();
}

// Sends a message and waits for the whole reply. Filmed: the wait for the first words is cut to a moment.
async function ask(text, { filmed = false } = {}) {
  if (filmed) await type(composer(), text);
  else await composer().fill(text);
  if (filmed) await frame(500);
  await composer().press("Enter");
  await stopButton().waitFor({ timeout: 1 * MINUTES });
  if (filmed) {
    await frame(600);
    await replies().last().locator("p, li, pre").first().waitFor({ timeout: 10 * MINUTES });
    await record(() => stopButton().isVisible());
  }
  await stopButton().waitFor({ state: "hidden", timeout: 10 * MINUTES });
  // The model names the chat once the first reply is in.
  await page
    .waitForFunction(() => document.querySelector('[data-testid="chat-title"]')?.textContent !== "New chat", null, { timeout: 2 * MINUTES })
    .catch(() => {});
  await sleep(400);
  if (filmed) await frame(1300);
}

// --- The run -----------------------------------------------------------------------------------------------

try {
  const installed = await waitForApp();
  for (const model of [quickModel, reasoningModel]) {
    if (!installed.includes(model)) throw new Error(`${model} is not installed in Ollama (installed: ${installed.join(", ") || "none"})`);
  }
  await learnComputer();
  const saved = await fetch(`${url}/api/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: url },
    body: JSON.stringify({ defaults: { contextLength: 8192 } }),
  });
  if (!saved.ok) throw new Error(`the settings were refused: ${await saved.text()}`);

  mkdirSync(SHOTS, { recursive: true });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1.5, colorScheme: "dark" });
  // The two models and no others: none of the others is ever loaded, or named in a picture.
  await context.route("**/api/models", async (route) => {
    const data = await (await route.fetch()).json();
    for (const engine of data.engines) engine.models = [quickModel, reasoningModel].filter((m) => engine.models.includes(m));
    const engine = data.engines.find((e) => e.models.includes(quickModel));
    data.suggested = engine ? { engine: engine.id, model: quickModel } : null;
    await route.fulfill({ json: data });
  });
  page = await context.newPage();
  await page.goto(url);
  await page.getByText(/^Ollama is running$/).waitFor({ timeout: 2 * MINUTES });
  await composer().waitFor();
  await sleep(800);

  // 1. Find a model, and get a first reply from it.
  log("demo: discover, and a first chat");
  await frame(900);
  await openDiscover();
  await sleep(300);
  await frame(2400);
  await chatWith(quickModel).scrollIntoViewIfNeeded();
  await sleep(200);
  await frame(1300);
  await chatWith(quickModel).click();
  await composer().waitFor();
  await sleep(300);
  await frame(700);
  await ask(DEMO_PROMPT, { filmed: true });

  // 2. The blind comparison: the question, both answers without names, the vote, the names.
  log("demo: the blind comparison");
  await button("Compare models").click();
  await page.getByRole("tab", { name: "Blind" }).click();
  const question = page.getByRole("textbox", { name: "Question for the blind comparison" });
  await question.waitFor();
  await sleep(300);
  await frame(1400);
  await type(question, BLIND_PROMPT);
  await question.press("Enter");
  await page.getByTestId("arena-progress").waitFor({ timeout: 1 * MINUTES });
  await sleep(1000);
  await frame(1300);
  const vote = page.getByRole("group", { name: "Which answer is better?" });
  const again = button("Ask again, with a new draw");
  await vote.or(again).waitFor({ timeout: 10 * MINUTES });
  if (!(await vote.isVisible())) throw new Error("the blind comparison ended without both answers");
  await sleep(700);
  await frame(3600);
  await shoot("blind-vote");
  await vote.getByRole("button", { name: "A is better" }).click();
  await again.waitFor();
  await sleep(700);
  await frame(3000);
  await shoot("blind-result");

  // 3. The same question to both, side by side. The answers aren't kept, so the screenshots are taken here.
  log("side by side");
  await page.getByRole("tab", { name: "Side by side" }).click();
  await page.getByLabel("Model A").selectOption({ label: quickModel });
  await page.getByLabel("Model B").selectOption({ label: reasoningModel });
  const comparePrompt = page.getByLabel("Prompt for both models");
  await comparePrompt.fill(COMPARE_PROMPT);
  await comparePrompt.press("Enter");
  await page.waitForFunction(() => document.querySelector('select[aria-label="Model A"]')?.disabled, null, { timeout: 1 * MINUTES });
  await page.waitForFunction(() => !document.querySelector('select[aria-label="Model A"]')?.disabled, null, { timeout: 10 * MINUTES });
  if (await page.getByRole("main").getByRole("alert").count()) throw new Error("a model failed in the comparison");
  await sleep(400);
  await shoot("compare");
  await button("Close comparison").click();

  // 4. The benchmark: the same prompt and settings for every model, five times each.
  log("demo: benchmark (the longest part)");
  await button("Usage & benchmark").click();
  await page.getByRole("tab", { name: /^Benchmark/ }).click();
  const runButton = button("Run benchmark");
  await runButton.waitFor();
  for (const model of [quickModel, reasoningModel]) await page.getByRole("checkbox", { name: model, exact: true }).check();
  await page.getByRole("radio", { name: /^Standard/ }).check();
  await sleep(300);
  await frame(1300);
  await runButton.click();
  // A glimpse of each model while it is measured.
  for (const model of [quickModel, reasoningModel]) {
    await page.getByText(`${model}: run 3 of 5`).waitFor({ timeout: 10 * MINUTES });
    await frame(800);
  }
  await runButton.waitFor({ timeout: 20 * MINUTES });
  if (await page.getByRole("tabpanel").getByRole("alert").count()) throw new Error("the benchmark failed for a model");
  await sleep(600);
  const showResults = () => page.getByRole("figure").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await showResults();
  await sleep(300);
  await frame(2800);
  await shoot("benchmark", showResults);

  // 5. Its card: the dialog in the demo, and the picture itself, as the app saves it.
  await button("Share…").click();
  const share = page.getByRole("dialog", { name: "Share a benchmark card" });
  await share.getByRole("img").waitFor();
  if (await share.getByRole("checkbox", { name: /hardware/ }).isChecked()) throw new Error("the card would name this computer");
  await sleep(400);
  await frame(3400);
  for (const theme of ["Dark", "Light"]) {
    await share.getByRole("radio", { name: theme }).check();
    await sleep(200);
    await hideComputer();
    const download = page.waitForEvent("download");
    await share.getByRole("button", { name: "Save PNG" }).click();
    await savePicture(`card-${theme.toLowerCase()}.png`, await (await download).path());
  }
  log("card: saved");
  await share.getByRole("button", { name: "Close" }).click();
  await button("Close usage and benchmark").click();
  await writeDemo();

  // 6. Discover again, now that both models have a speed measured here.
  await openDiscover();
  await page.getByText(/measured here on/).nth(1).waitFor();
  await shoot("discover");
  await button("Close discover models").click();

  // 7. A few more chats for the chat list, then the one in the screenshot.
  for (const prompt of CHATS) {
    log(`chat: ${prompt.slice(0, 40)}…`);
    await button("New chat").click();
    await chooseModel(quickModel);
    await ask(prompt);
  }
  log("chat: the one in the screenshot");
  await button("New chat").click();
  await chooseModel(reasoningModel);
  await ask(CHAT_PROMPT);

  // The three chats in between move back in time, so that the list shows its groups.
  const dbFile = readdirSync(dataDir).find((f) => f.endsWith(".db"));
  const db = new DatabaseSync(join(dataDir, dbFile));
  db.exec("PRAGMA busy_timeout = 5000");
  const ids = db.prepare("SELECT id FROM chats ORDER BY id").all().map((row) => row.id);
  const DAY = 24 * 60 * MINUTES;
  ids.slice(1, -1).forEach((id, i) => {
    const when = Date.now() - [1, 3, 5][i] * DAY;
    db.prepare("UPDATE chats SET created_at = ?, updated_at = ? WHERE id = ?").run(when, when, id);
  });
  db.close();
  await page.reload();
  await page.getByRole("navigation", { name: "Saved chats" }).getByRole("button").first().click(); // the latest chat
  await replies().last().waitFor();
  await sleep(800);
  await shoot("chat", () => page.getByTestId("user-message").first().scrollIntoViewIfNeeded());

  log(`done: demo.gif and screenshots/ in ${rehearsal ? OUT : "docs/"}`);
  await stop(0);
} catch (e) {
  console.error(`[showcase] ${e instanceof Error ? e.stack : e}`);
  await page?.screenshot({ path: join(tmpdir(), "loam-showcase-failed.png") }).catch(() => {});
  await stop(1);
}

// The frames as one GIF, each shown for its own time.
async function writeDemo() {
  const small = await Promise.all(frames.map((f) => sharp(f.png).resize({ width: DEMO_WIDTH }).png().toBuffer()));
  const gif = await sharp(small, { join: { animated: true } })
    .gif({ delay: frames.map((f) => Math.max(20, Math.round(f.ms))), loop: 0, effort: 10, colours: 256, dither: 0, interFrameMaxError: 4 })
    .toBuffer();
  writeFileSync(join(OUT, "demo.gif"), gif);
  const seconds = frames.reduce((sum, f) => sum + f.ms, 0) / 1000;
  log(`demo: ${frames.length} frames, ${seconds.toFixed(1)} s, ${(gif.length / 1e6).toFixed(1)} MB`);
}
