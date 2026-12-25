<p align="center">
  <img src="app/icon.png" alt="" width="96" height="96">
</p>

<h1 align="center">Loam</h1>

<p align="center">
  <strong>Chat client for Local Offline AI Models, on macOS and Linux.</strong><br>
  One interface for Ollama, LM Studio, llama.cpp and MLX.
</p>

<p align="center">
  <a href="https://github.com/fcarlucc/loam/actions/workflows/ci.yml"><img src="https://github.com/fcarlucc/loam/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey" alt="macOS and Linux">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png">
    <img src="docs/screenshots/chat-light.png" alt="A chat in Loam: a reasoning model's reply with code, the chat list grouped by date, model and reasoning pickers" width="900">
  </picture>
</p>

Loam is a chat app for the AI models that run on your own computer. It works with [Ollama](https://ollama.com) out
of the box, and with LM Studio, llama.cpp, MLX or any other local server that speaks the OpenAI chat API. No account,
no cloud, no telemetry: everything lives on your machine.

## Why

Local engines are great at running models and plain at chatting with them. I wanted what I was used to in the big
chat apps (message versions, branches, search, attachments, reasoning controls) for the models on my own machine, in
one app whatever engine runs them. The other options were a bare chat box or a server platform that needs Docker.
Loam is the one in between: a fast, polished app for one person, the way I like to use it every day.

## Features

**Chat**
- Streaming replies with Markdown and syntax-highlighted code; stop, regenerate, retry
- Math formulas (LaTeX) and Mermaid diagrams, drawn inside the app
- Edit a sent message or regenerate a reply: every version is kept, switch between them with ◀ 2/3 ▶
- Regenerate a reply with another model, from any engine, to compare: the new version says which model wrote it
- Branch a conversation from any reply into a new chat
- Reasoning models: turn reasoning off, on or to a level per chat, and read what the model thought
- Text, code and image attachments, kept with the chat and deleted with it
- Per-chat system prompt, temperature and context length
- Compact a long chat: the model summarizes the older messages to free its context, by hand or automatically when
  the context is nearly full; the summary can be read and undone. A message too long for one summarizing request
  is summarized from its start and its end
- Speed, tokens and context use under every reply
- Keyboard first: ⌘K opens a command palette for every action, chat and model; ⌘/ lists the shortcuts

**History**
- Chat list grouped by date, with full-text search across every message
- Deleting a chat wipes its text from the database files, not just from the list
- Temporary chats: never saved, never listed or searchable, gone once you leave them

**Models**
- Every local engine in one place: the model picker groups models by engine, and the sidebar shows which are running
- One-click download of popular Ollama models, labelled by how well they fit your computer: a Mac's memory, or
  a graphics card's own memory on a PC
- See what's loaded in memory and free it; start and stop Ollama from the sidebar
- Two models side by side on the same prompt, to help you pick one

**Privacy**, details in [SECURITY.md](SECURITY.md)
- The app listens on `127.0.0.1` only, and rejects requests from other websites
- The page loads nothing from the internet, and images in replies are never loaded automatically
- Engines must be on this machine unless you opt in explicitly
- All of this is covered by tests that run on every push

## Getting started

Requirements: macOS or Linux, Node.js 24 or later, or 22 from 22.16 on, and at least one engine (see below).

```bash
git clone https://github.com/fcarlucc/loam.git && cd loam
npm install
npm run dev       # starts Ollama if it isn't running, and stops it when the app exits
npm run dev:raw   # leaves Ollama alone: for the other engines, or an Ollama you look after yourself
```

Linux support is new and still experimental ([#26](https://github.com/fcarlucc/loam/issues/26)): the tests run there
on every push, but it has seen few real machines yet. Reports are welcome.

Then open the address printed in the terminal (<http://localhost:3000>, or the next free port). For daily use,
`npm run build && npm start` runs the faster production build on <http://127.0.0.1:3000>.

A one-command install from npm (`npx loam-ai`) is ready but **not released yet**. How it will work, where your data is,
how to back it up and how to move from a clone: [docs/INSTALL.md](docs/INSTALL.md).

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

## Data and configuration

Chats and settings live in one folder, outside the project:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Loam` |
| Linux | `~/.local/share/loam` (or `$XDG_DATA_HOME/loam`) |

To back them up, copy the whole folder while the app is stopped: SQLite keeps recent changes in `loam.db-wal` next to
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

Loam aims to be the place to discover, compare and use the AI models that run on your own computer. Three
principles decide what gets built:

- **Local-first**: your data stays with you, and everything works offline
- **Simple**: installed in a minute, with no infrastructure to run
- **Hardware-aware**: it knows your computer, and helps you pick and run the models that suit it

| Release | Focus |
| --- | --- |
| [v0.2 · Easy to adopt](https://github.com/fcarlucc/loam/milestone/1) | Linux next to macOS; any Ollama install; data in the system's folder for app data; one-command install; a first run that leads to the first conversation |
| [v0.3 · Discover, compare, benchmark](https://github.com/fcarlucc/loam/milestone/2) | Model discovery for your hardware; a blind arena to vote between two hidden models; benchmarks that can be repeated and shared |
| [v0.4 · Desktop, Windows and distribution](https://github.com/fcarlucc/loam/milestone/3) | A desktop app with a global shortcut; Windows; a download for each system |
| [Later](https://github.com/fcarlucc/loam/milestone/4) | MCP tools with an approval step; projects; chat with your documents; PDF attachments; artifacts; prompt library; export and import; local voice input |

Progress is tracked in the [issues](https://github.com/fcarlucc/loam/issues). Windows may move earlier if people
ask for it.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) for setup and tests. What changed between
versions is in the [changelog](CHANGELOG.md). Please report security issues privately, as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
