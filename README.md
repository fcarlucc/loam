<p align="center">
  <img src="app/icon.png" alt="" width="96" height="96">
</p>

<h1 align="center">Loam</h1>

<p align="center">
  <strong>Your private AI workspace.</strong><br>
  Discover, compare and chat with AI models running on your own hardware.<br>
  No cloud. No account. No telemetry. No Docker.
</p>

<p align="center">
  <a href="https://fcarlucc.github.io/loam/">Website</a> ·
  <a href="#getting-started"><strong>Install</strong></a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#privacy-checked-by-tests">Privacy</a> ·
  <a href="#features">Features</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

<p align="center">
  <a href="https://github.com/fcarlucc/loam/actions/workflows/ci.yml"><img src="https://github.com/fcarlucc/loam/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey" alt="macOS and Linux">
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Loam at work: finding a model in Discover, a first reply, a blind comparison with its vote, and the benchmark with its card" width="900">
</p>

<p align="center">
  <sub>Recorded from the app with <code>scripts/showcase.mjs</code> and two small models, Llama 3.2 3B and Qwen 3.5 2B. The waits
  are cut (a model loading, the blind answers, the benchmark running); nothing is sped up.</sub>
</p>

Loam is an app for the AI models that run on your own computer. It works with [Ollama](https://ollama.com) out of
the box, and with LM Studio, llama.cpp, MLX or any other local server that speaks the OpenAI chat API: one place to
choose a model that suits your machine, talk to it, and see how it compares with another.

Loam is fertile soil: ground of your own, to grow things in. It is also **L**ocal, **O**pen **A**nd **M**ine.

## What you get

<table>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/discover-dark.png"><img src="docs/screenshots/discover-light.png" alt="Discover: small models, each with its size, what it can do and whether it should run well here; an installed one shows the speed measured on this computer" width="440"></picture>
      <br><strong>Models that suit your computer.</strong> Each one labelled by how well it should run here, an estimate and
      said as one. A speed is shown only if you measured it.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png"><img src="docs/screenshots/chat-light.png" alt="A chat in Loam: a reply with a table under the model's collapsed reasoning, the chat list grouped by date, the model and reasoning pickers" width="440"></picture>
      <br><strong>A chat you'd use every day.</strong> Message versions, branches, full-text search, attachments,
      reasoning controls, math and diagrams, for any model on any engine.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/blind-vote-dark.png"><img src="docs/screenshots/blind-vote-light.png" alt="A blind comparison before the vote: two answers called A and B, and the question: which answer is better?" width="440"></picture>
      <br><strong>Judge the answer, not the name.</strong> Two of your models answer the same question. You see both at once,
      without knowing who wrote them.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/blind-result-dark.png"><img src="docs/screenshots/blind-result-light.png" alt="The same comparison after the vote: the names of the two models, their speed, and the answer that was chosen" width="440"></picture>
      <br><strong>Then the names come out</strong>, with the speed of each. Or compare two models
      <a href="docs/screenshots/compare-light.png">side by side</a>, names in sight.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/benchmark-dark.png"><img src="docs/screenshots/benchmark-light.png" alt="The benchmark: two models measured five times each, with the middle value and the range of their speeds" width="440"></picture>
      <br><strong>A benchmark of your own machine.</strong> The same prompt and settings for every model, repeated to show how
      much the speed varies, and kept over time.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/card-dark.png"><img src="docs/screenshots/card-light.png" alt="A benchmark card: the generation speed of two models, with the number of runs, the protocol and the date" width="440"></picture>
      <br><strong>A card to share it.</strong> A picture, JSON or Markdown, made on your computer and sent nowhere. Your
      hardware is on it only if you say so.
    </td>
  </tr>
</table>

## Privacy, checked by tests

Every local app says your data stays with you. Here it is a set of tests that run on every push, on macOS and Linux,
and fail the build if a promise breaks:

| The promise | What the tests check |
| --- | --- |
| **Only you can reach it** | The app listens on `127.0.0.1` only, and every API route refuses requests from another host or another website |
| **Nothing leaves the page** | The browser tests fail if the page requests anything outside the app, whatever a reply contains; images in replies are never loaded on their own |
| **Deleted means deleted** | After a chat is deleted, its text is gone from the database files, not just from the list |
| **Temporary means temporary** | A temporary chat writes nothing to the database |
| **Engines stay on this machine** | An engine URL on another machine is refused unless you opt in explicitly |

No account, no telemetry, no analytics. The details, and what is out of scope, are in [SECURITY.md](SECURITY.md).

## Three principles

- **Local-first**: your data stays with you, and everything works offline
- **Simple**: installed in a minute, with no infrastructure to run
- **Hardware-aware**: it knows your computer, and helps you pick and run the models that suit it

## Why

Local engines are great at running models and plain at chatting with them. I wanted what I was used to in the big
chat apps (message versions, branches, search, attachments, reasoning controls) for the models on my own machine, in
one app whatever engine runs them. The other options were a bare chat box or a server platform that needs Docker.
Loam is the one in between: a fast, polished app for one person, the way I like to use it every day.

## Features

**Chat**
- A guide on the first run: it finds what is missing (an engine, a model) and leads to the first reply
- Streaming replies with Markdown and syntax-highlighted code; stop, regenerate, retry
- Web pages, SVG drawings, Markdown documents and CSV tables in a reply open next to the chat, and are saved as a file.
  Pages run in a box kept from the internet and from your chats
- Math formulas (LaTeX) and Mermaid diagrams, drawn inside the app
- Edit a sent message or regenerate a reply: every version is kept, switch between them with ◀ 2/3 ▶
- Regenerate a reply with another model, from any engine, to compare: the new version says which model wrote it
- Branch a conversation from any reply into a new chat
- Reasoning models: turn reasoning off, on or to a level per chat, and read what the model thought
- Text, code, PDF and image attachments (of a PDF, the text in it, read on your machine), kept with the chat and deleted with it
- Per-chat system prompt, temperature and context length
- Compact a long chat: the model summarizes the older messages to free its context, by hand or automatically when
  the context is nearly full; the summary can be read and undone. A message too long for one summarizing request
  is summarized from its start and its end
- Speed, tokens and context use under every reply
- Keyboard first: ⌘K opens a command palette for every action, chat and model; ⌘/ lists the shortcuts

**History**
- Chat list grouped by date, with the chats you pin at the top, and full-text search across every message
- Deleting a chat wipes its text from the database files, not just from the list
- Export a chat to Markdown, or all of them to JSON; import them back, or your history from Open WebUI, ChatGPT or Claude
- Back up everything to one file, and restore it: you see what a backup holds before anything is replaced
- Temporary chats: never saved, never listed or searchable, gone once you leave them

**Models**
- Every local engine in one place: the model picker groups models by engine, and the sidebar shows which are running
- Discover: a short list of models for Ollama, filtered by use, size and what they can do, and labelled by how well
  they should fit this computer: a Mac's memory, or a graphics card's own memory on a PC. The list ships with Loam and
  is never fetched
- See what's loaded in memory and free it; start and stop Ollama from the sidebar

**Compare and measure**
- Two models on the same question, side by side with their speed
- Blind: two of your models are drawn, you see both answers at once without names, and vote; then the names come out.
  Go on chatting with either answer. Votes are kept only if you ask, and never with the question or the answers
- A benchmark with the same prompt and settings for every model: one run (quick), five (standard), or five and three
  more with a long text (extended), with the middle value, the range and the wait for the first word. How it measures,
  and how to repeat it without Loam: [docs/BENCHMARK.md](docs/BENCHMARK.md)
- Benchmark cards: the results as a picture, JSON or Markdown, saved where you choose and sent nowhere. Your hardware
  is on them only if you tick the box

## Getting started

Requirements: macOS or Linux, Node.js 24 or later, or 22 from 22.16 on, and at least one engine (see below).

```bash
git clone https://github.com/fcarlucc/loam.git && cd loam
npm install
npm run dev       # starts Ollama if it isn't running, and stops it when the app exits
npm run dev:raw   # leaves Ollama alone: for the other engines, or an Ollama you look after yourself
```

Then open the address printed in the terminal (<http://localhost:3000>, or the next free port). For daily use,
`npm run build && npm start` runs the faster production build on <http://127.0.0.1:3000>.

Linux support is new and still experimental: the tests run there on every push, but it has seen few real machines yet.
Reports are welcome: [what to try, and where to write](docs/BETA.md).

A one-command install from npm (`npx loam-ai`) is ready but **not on npm yet**: the command doesn't work today. How it
will work, where your data is, how to back it up and how to move from a clone: [docs/INSTALL.md](docs/INSTALL.md).

## Engines

Loam is a client: it connects to the engines you already run and never runs models itself. Ollama at
`http://localhost:11434` is set up from the start. To add another, open **Engines** in the sidebar, pick a preset,
check the URL and press **Test connection**.

| Engine | Start it with | Preset URL |
| --- | --- | --- |
| [Ollama](https://ollama.com) | the Ollama app, `brew install ollama`, or its Linux installer | `http://localhost:11434` |
| [LM Studio](https://lmstudio.ai) | Developer tab, "Start server" | `http://127.0.0.1:1234/v1` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | `llama-server -m model.gguf` | `http://127.0.0.1:8080/v1` |
| [MLX](https://github.com/ml-explore/mlx-lm) (Macs only) | `mlx_lm.server --model …` | `http://127.0.0.1:8080/v1` |
| Anything else | a server with the OpenAI chat API | its base URL, usually ending in `/v1` |

Chatting works the same everywhere. Downloading, deleting and unloading models are Ollama only; the other servers
manage their own models. Details in [docs/ENGINES.md](docs/ENGINES.md).

### Starting and stopping Ollama

`npm run dev` looks at how Ollama is installed and never leaves a model in memory behind:

| Your Ollama | When the app starts | When the app exits |
| --- | --- | --- |
| Homebrew's `ollama` on a Mac | its service is restarted | the service is stopped |
| The `ollama` command, not running (Linux, or a Mac with the Ollama app closed) | `ollama serve` runs under Loam | it is ended, even if Loam is killed |
| Already running (the Ollama app, the system service on Linux) | used as it is | left running, its models unloaded from memory |

With Homebrew, Loam treats the service as its own: an Ollama that was already running is restarted when the app
starts and **stopped when it exits**, so that no model is left in memory. If other programs on your Mac use that
Ollama, start Loam with `npm run dev:raw` (nothing is touched) or `LOAM_OLLAMA=external npm run dev` (Ollama keeps
running, only its models are unloaded).

The sidebar's power switch is there in the first two cases. `LOAM_OLLAMA=brew`, `serve` or `external` picks a row
yourself, and `LOAM_OLLAMA_BIN` says where the `ollama` command is when it isn't on the `PATH`. On Linux, models
downloaded while the system service ran belong to that service: an `ollama serve` under Loam won't list them.

Only engines on this machine are accepted (`localhost`, `127.0.0.1`, `[::1]`): an engine on another computer would
send your messages over the network. To allow it anyway, start the app with `ALLOW_REMOTE_ENGINES=1`; such engines
are then marked **Remote**.

#### Models on another disk

Models stay in Ollama's own folder on your computer unless you choose otherwise, in **Models & memory**, under *Where
models are kept*. Pick an external disk there and Ollama uses it from then on: plug it into another computer with Loam,
choose it there too, and the same models are ready. Your chats stay on the computer.

- It works in the first two rows of the table. With Homebrew, quit Loam and start it again after choosing: Loam then runs
  `ollama serve` itself, as the service can't be given a folder. An Ollama that was already running keeps its own folder,
  which the Ollama app lets you change in its settings.
- Nothing is copied, moved or deleted. To take along the models you have, copy what is in `~/.ollama/models` to a folder
  called `ollama-models` on the disk, with Loam closed, and then choose the disk.
- If the disk isn't connected, Ollama isn't started and Loam says so: connect it and try again, or go back to this
  computer's models. Stop Ollama before you unplug the disk; there is a button for it.
- On a folder you chose, Ollama's own clean-up is off, so that it can't delete a copy that isn't finished. Updating a
  model there can leave its old files behind.
- A model runs in the computer's memory, not on the disk: a disk saves space, and doesn't make a model faster.

## Data and configuration

Chats and settings live in one folder, outside the project:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Loam` |
| Linux | `~/.local/share/loam` (or `$XDG_DATA_HOME/loam`) |

To back them up, use **Back up and restore** (the box at the bottom of the sidebar), also while you are chatting. Before
a restore, Loam saves what was there in `backups/` inside this folder. By hand, copy the whole folder while the app is
stopped: SQLite keeps recent changes in `loam.db-wal` next to
the database, so the `.db` file alone may be incomplete.

Earlier versions kept them in the project's `data/` folder. The first start of this version moves the database to
the new folder, whole, and leaves a `MOVED.txt` behind saying where it went. If the database is in use by an older
copy of the app nothing is moved until the next start, and two copies starting at once take turns (the empty
`loam.lock` file in the folder is how). Make a copy of `data/` first, with the app stopped, if you want a backup.

| Variable | Default | |
| --- | --- | --- |
| `OLLAMA_HOST_URL` | `http://localhost:11434` | Where the built-in Ollama is |
| `LOAM_DATA_DIR` | the folder above | Where chats and settings are stored (`OLLAMA_WRAP_DATA_DIR`, its old name, still works) |
| `LOAM_OLLAMA` | worked out | `brew`, `serve` or `external`: how `npm run dev` starts and stops Ollama |
| `LOAM_OLLAMA_BIN` | found on the `PATH` | The `ollama` command to run |
| `ALLOW_REMOTE_ENGINES` | unset | `1` accepts engines on other machines |

## Roadmap

Loam aims to be the place to discover, compare and use the AI models that run on your own computer. The
[three principles](#three-principles) decide what gets built.

| Step | | What is in it |
| --- | --- | --- |
| v0.2 · Easy to adopt | Released | Linux next to macOS; any Ollama install; every local engine in one place; a first run that leads to the first conversation; model discovery, the blind arena and benchmarks to share |
| v0.3 · Your chats, your files | Released | PDFs; previews of pages, drawings, documents and tables; export and import; back up and restore; pinned chats |
| [v0.4 · Desktop, Windows and distribution](https://github.com/fcarlucc/loam/milestone/3) | Next | A desktop app with a global shortcut; Windows; a download for each system |
| [Later](https://github.com/fcarlucc/loam/milestone/4) | Not scheduled | MCP tools with an approval step; projects; chat with your documents; prompt library; local voice input |
| v1.0 | When it is complete and well tested | Installed with [one command](https://github.com/fcarlucc/loam/issues/3), and tried on [real machines](https://github.com/fcarlucc/loam/issues/43), Linux and NVIDIA first |

What each release brought is in the [changelog](CHANGELOG.md). Progress is tracked in the
[issues](https://github.com/fcarlucc/loam/issues). Windows may move earlier if people ask for it.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) for setup and tests. What changed between
versions is in the [changelog](CHANGELOG.md). Please report security issues privately, as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The npm package also carries third-party code under its own licenses, including
elkjs (EPL-2.0): see [`docs/INSTALL.md`](docs/INSTALL.md#licenses).
