# Contributing

Thanks for helping. Issues and pull requests are welcome: bugs, features from the roadmap, docs.

## Setup

Requirements: macOS or Linux, Node.js 24 or later, or 22 from 22.16 on, and Ollama (the official app, Homebrew's
`brew install ollama`, or the Linux installer).

```bash
npm install
npm run dev       # starts Ollama if it isn't running, and stops it when the app exits
npm run dev:raw   # leaves Ollama alone
```

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm run test:unit       # functions tested on their own: the benchmark's figures, how well a model fits, migrations, the launcher
npm run test:api        # API tests against a fake Ollama, no model needed
npm run test:lifecycle  # starting and stopping Ollama with the app (scripts/dev.mjs)
npm run test:ui         # browser tests of the UI, same fake Ollama (Chromium: npx playwright install chromium, once)
```

The lifecycle tests run three ways: with a stand-in for the `ollama` command (anywhere, CI included), and with the
real Ollama, as Homebrew's service and as `ollama serve`. The last two restart your Ollama, so they skip themselves
when it is already running or isn't installed. `npm run test:e2e` runs the API and the lifecycle tests together. CI
runs them on macOS and Ubuntu, where only the stand-in is there.

The browser tests (`tests/ui`, [Playwright](https://playwright.dev)) start the app with a throwaway database and a
fake Ollama, like the API tests, and click through the main flows: the first run, sending and stopping a reply, versions,
the chat list and search, Discover, both comparisons, the benchmark and its cards, an engine that dies, themes. They
also check every screen with [axe](https://github.com/dequelabs/axe-core) for accessibility. The page is kept off the
internet while they run. When a test fails, `playwright-report/` holds a trace of what the
browser saw (`npx playwright show-report`). To watch them run: `npx playwright test --headed`, or `--ui`.

## The model catalog

The models Loam offers to download are in [`lib/catalog.json`](lib/catalog.json), smallest first. No code to touch:

1. `npm run catalog -- qwen3.5:9b` prints what Ollama's registry says of a model: parameters, quantization, download
   size, license. It downloads no model.
2. Add the entry. Capabilities are those on the model's page in [Ollama's library](https://ollama.com/library); `goodFor`
   is what someone would choose it for; `note` is a few plain words, without superlatives. Each field is described in
   [`lib/catalog.schema.json`](lib/catalog.schema.json), which most editors read as you type. Two are only for some models:
   `mixture` for a mixture of experts, which answers quicker than its size suggests, and `appleSilicon` for a build made for
   Ollama's MLX engine (an `-mlx` tag), which is offered only on Macs with Apple silicon.
3. `npm run test:unit` checks the file, as CI does. `npm run catalog` alone compares every entry with the registry.

A good catalog is short: a model earns its place by being the better choice for some computer or some use, and one that
it replaces goes. The file ships with the app and is never fetched: a newer catalog comes with a newer release.

## Screenshots and the demo

The pictures in the README come from the app itself: `npm run showcase -- <model> <another model>` starts a copy of
the app on a throwaway data folder, has two small installed models answer, compare and run the benchmark, and writes
`docs/screenshots/` and `docs/demo.gif`. Run it again when the interface changes, with nothing else busy on the computer:
the speeds shown are the ones it measures. The top of `scripts/showcase.mjs` says what is staged, and how to
rehearse without Ollama. The pictures don't say which computer they come from; look at each one before you commit it.

The icon is drawn in `docs/brand/icon.svg` (and `icon-small.svg`, for 16 and 24 pixels). `npm run brand` makes
every other picture from them: the app's icon and favicon, `logo.png`, the desktop icons in `docs/brand/desktop/`
and the social preview. Change the drawings, never the pictures.

## The npm package

`npm run pack` builds the app and puts it together with the `loam` command as an npm package, in `dist/` (see
`scripts/pack.mjs`). It publishes nothing. `npm run test:package` then installs that file into an empty folder with
the network refused, and starts it. To put the installed command through the lifecycle tests too:

```bash
npm install --offline --prefix /tmp/loam-try "$PWD"/dist/loam-ai-*.tgz
LOAM_TEST_LAUNCHER=/tmp/loam-try/node_modules/loam-ai/bin/loam.cjs npm run test:lifecycle
```

The package carries the licenses of everything in it (`THIRD_PARTY_LICENSES.md`, made by `scripts/licenses.mjs`). A new
dependency whose license isn't on the list there, or that comes without its text, makes `npm run pack` fail: look at
the license before adding it. Releases are described in [docs/RELEASING.md](docs/RELEASING.md).

Started by hand, the package uses your real chats, as the published one will: set `LOAM_DATA_DIR` to a throwaway
folder to try it.

## Ground rules

- **Three principles decide what gets built**: local-first, simple, hardware-aware (see the roadmap in the README).
  A feature that needs an account, a server of its own or a connection to work doesn't belong here.
- **Privacy first.** No telemetry, no remote assets, no new outbound connections. A change that touches the network or
  the API must keep the guards in `proxy.ts` and extend the tests in `tests/e2e/suites/security.mjs`.
- **Every API change comes with tests** in `tests/e2e`, against the fake Ollama (`tests/e2e/helpers/fake-ollama.mjs`)
  and the fake OpenAI-compatible server (`tests/e2e/helpers/fake-openai.mjs`). The app only ever talks to engines
  through `lib/engines` (see [`docs/ENGINES.md`](docs/ENGINES.md)); a new kind of engine gets its own fake and runs
  the shared chat suite.
- **A change to the UI keeps `npm run test:ui` green**, and a new flow gets a test in `tests/ui`. Target elements by
  their role and accessible name; add a `data-testid` only where there is no such name.
- **A change to the database is a new migration** at the end of `MIGRATIONS` in `lib/migrations.ts`, with a test in
  `tests/unit/migrations.test.mjs` that starts from a database at the version before it. Never edit a migration
  that has shipped.
- **Never use real chats** in tests, screenshots or bug reports. Tests use a throwaway database
  (`LOAM_DATA_DIR`).
- Keep pull requests small and focused, with a short description of what changes for the user.
- **A change a user would notice gets a line in [`CHANGELOG.md`](CHANGELOG.md)**, under "Unreleased", in the same
  pull request: what changed for them, in their words, not the commit's. A refactoring or a test doesn't need one.

## Reporting a security issue

See [SECURITY.md](SECURITY.md): please report it privately, not in a public issue.
