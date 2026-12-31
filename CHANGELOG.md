# Changelog

What changed in Loam, for the people who use it. The layout follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). Before 1.0, a minor version (0.2, 0.3) may change how
things work.

## [Unreleased]

### Added

- **Keep your models on another disk**, if you want to: choose it in Models & memory, and take the models from one computer
  to another without downloading them again. Until you do, they stay on this computer as before, and you can go back at any
  time. Loam says when the disk isn't connected instead of starting without your models. It works where Loam starts Ollama.
- **More models to choose from**: Gemma 4 26B, a large model that reads only a part of itself for each word, and on Macs with
  Apple silicon the Gemma 4 builds made for them.
- **A quicker model, when one is slow**: if a benchmark finds a model under 10 tokens a second, Loam says which one from its
  list to try instead.

### Changed

- **On a Mac, "Runs well" takes the chip into account**: a large model that fits in memory but would answer slowly is now
  said to run slowly. A speed you measured yourself counts more than the estimate.

## [0.3.0] - 2026-12-29

The first start updates the database, and Loam 0.2.0 can't open it afterwards. To be able to go back, follow
[the steps to copy your data](docs/INSTALL.md) first, with Loam closed.

### Added

- **Attach PDFs**: their text is taken out on your computer and goes to the model like a text file's. A scan has no text
  to take, and Loam says so, as it does for the pages without any and for files with a password. Chinese, Japanese and
  Korean are read too.
- **Preview what a model writes** next to the chat, and save it as a file: pages (HTML), drawings (SVG), documents
  (Markdown) and tables (CSV). A page starts only when you ask, and can reach neither the internet nor your chats.
- **Export and import chats**: a chat as Markdown to read or share, one or all of them as JSON with every version and
  file, and back in. Exports from Open WebUI, ChatGPT and Claude can be imported too. Everything is read on your
  computer, and imported replies don't count in the usage figures.
- **Back up and restore**: every chat, its files and the settings in one file, saved while you go on using Loam. A backup
  is checked, and shows what it holds, before it replaces anything, and what it replaces is kept.
- **Pin a chat** to keep it at the top of the list, from its row or the command palette.

### Changed

- **A new icon**: the letter L, with a seed in the ground it makes.

### Fixed

- **Ctrl+C pressed twice** no longer interrupts the stopping of Ollama, or the unloading of its models. Loam also says
  that it is stopping Ollama, which can take a few seconds.
- **A very long chat** (over a thousand messages in a row) can be deleted.

### Security

- Next.js 16.5.3 and newer versions of the libraries that had known vulnerabilities. Next's image service, which Loam
  never used, is now off.
- Started from the source, Loam no longer lets Next.js ask the npm registry for its own new versions and security
  advisories.

## [0.2.0] - 2026-12-25

### Added

- **One command to install it**: `npx loam-ai`, with the app already built. `npm install -g loam-ai` gives the `loam`
  command. See [`docs/INSTALL.md`](docs/INSTALL.md).
- **Other engines next to Ollama**: LM Studio, llama.cpp and MLX, or any server that speaks the OpenAI chat API. Every
  engine's models appear in one picker, and comparisons and benchmarks work across engines. See
  [`docs/ENGINES.md`](docs/ENGINES.md).
- **Linux**: the app, its launcher and its tests run on Linux as on macOS.
- **Ollama however it is installed**: Homebrew's service, the desktop app, the Linux service or the bare `ollama`
  command. Loam starts it if it has to, and never leaves a model in memory when it exits. Homebrew's service is
  restarted with the app and stopped with it, even if it was running before; any other Ollama that was already running
  is left running.
- **Temporary chats** that are never saved.
- **Regenerate a reply with another model**, kept as a version next to the first.
- **Compact a chat**: the older messages are replaced by a summary to free the model's context.
- **Command palette** (⌘K, or Ctrl+K) and keyboard shortcuts for the common actions.
- **Math and diagrams** in replies (KaTeX and Mermaid), drawn in the app with nothing fetched from the internet.
- **Compare says what each model is doing** (starting, thinking, writing), with the time passing, and shows its
  reasoning.
- **A guide for the first run**: how to get an engine, start it, and choose a first model that suits the computer.
- **Discover models**: which models this computer can run, and which one suits what, with filters. A speed is shown
  only if it was measured here.
- **Benchmark modes**: quick, standard and extended, with the median, the range of the runs and the time to first
  token.
- **Benchmark cards**: share the results as a picture, JSON or Markdown, made on this computer and sent nowhere.
- **Blind comparison**: two of your models answer the same question unnamed, you say which is better, then the names
  come out, and you can go on chatting with either answer. Votes are kept only if you ask, on this computer.

### Changed

- **Chats and settings are kept in the system's folder for app data**, outside the project. An existing database is moved
  there, whole, at the first start: [where it goes, and how to back it up first](README.md#data-and-configuration).
- **Models are judged against the graphics card's memory** where there is one, and against the processor on an Intel
  Mac or a computer without a supported card. The label is an estimate from the model's size, and says so.
- **A database written by a newer Loam is refused** with a message that says so, and left untouched.
- **The roadmap** is now organised around three principles: local-first, simple, hardware-aware.
- **The benchmark has a tab of its own** next to usage and history, and a command in the palette.
- **The models offered for download** are up to date, with their capabilities and licences, in a file anyone can
  propose a change to.

### Fixed

- **A database that can't be opened** is explained in the page, instead of showing no chats.
- **Two copies of the app started together** no longer fail with "database is locked" on a new or an older database.
- The launcher no longer picks a port it can't listen on (seen on Linux, where a port can be held by an outgoing
  connection that nothing answers on).
- **Accessibility**: readable colours in the light theme, code blocks, tables and the usage chart reachable from the
  keyboard, and a heading on every page.
- **The benchmark's reading speed** is right on every run, not only the first. Earlier results are kept and marked;
  what is measured, and how, is written in [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

## [0.1.0] - 2026-11-02

First public release, for macOS with Ollama.

### Added

- **Chat**: streaming replies with Markdown and code, stop, regenerate and retry, versions of a reply, editing a sent
  message, branching a conversation into a new chat, reasoning on, off or by level with a fold-out thinking block,
  text and image attachments, settings per chat, titles written by the model, optional desktop notifications.
- **History**: the chat list grouped by date, full-text search, and deleting a chat wipes it from the database files.
- **Models**: a picker with one-click downloads labelled by how well they fit the Mac's memory, a models and memory
  panel, starting and stopping Ollama from the sidebar, side-by-side answers from two models, a speed benchmark and
  a usage dashboard.
- **Privacy**: a server that listens on this computer only, Host and Origin checks on every API route, no remote
  assets, no telemetry, all covered by tests that run on every push. See [SECURITY.md](SECURITY.md).

[Unreleased]: https://github.com/fcarlucc/loam/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/fcarlucc/loam/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/fcarlucc/loam/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/fcarlucc/loam/releases/tag/v0.1.0
