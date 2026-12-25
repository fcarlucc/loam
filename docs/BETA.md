# Testing Loam before the launch

Loam is written on one Mac. Its tests run on macOS and Linux at every change, but against a stand-in engine, and the
reading of graphics cards is tested on sample output only. A few people running it on their own computers would tell
us what tests can't. Ten minutes are enough.

**Never paste a real conversation in a report**: issues are public. Make up a prompt instead.

## What to try

1. **Install and start** from the [README](../README.md#getting-started). Note anything you had to guess.
2. **Your computer**: open *Discover models*. Are the chip, the graphics card and its memory right?
3. **First model**: download one the app suggests, and ask it something. Does the label ("Runs well", "Tight fit",
   "Runs slowly") match what you see?
4. **Chat**: stop a reply halfway, regenerate it, close the app and open it again. Is everything still there?
5. **Two models**: one comparison side by side, and one blind.
6. **Benchmark**: a *Standard* run, with other heavy programs closed. A benchmark card is a good attachment for your
   report: it holds speeds and model names, and your hardware only if you choose so.
7. **Closing**: press Ctrl+C. An Ollama that Loam started must stop. One that was already running as a service is
   treated as the README describes.
8. **Send us the report** with the [beta report form](https://github.com/fcarlucc/loam/issues/new?template=beta_report.yml),
   also if all went well: "it works on this computer" is what we need to know.

## Computers we need

"Tests" is what CI does at every change; "by hand" is a person using the app with a real model.

| System | Graphics | Ollama installed as | Tests | By hand |
|---|---|---|---|---|
| macOS, Apple silicon | built in | Homebrew service | yes | yes |
| macOS, Apple silicon | built in | desktop app | stand-in | **wanted** |
| macOS, Intel | any | any | no | **wanted** |
| Linux | NVIDIA | system service | stand-in | **wanted** |
| Linux | NVIDIA | `ollama serve` by hand | stand-in | **wanted** |
| Linux | AMD | system service | stand-in | **wanted** |
| Linux | none | any | stand-in | **wanted** |
| Windows | any | any | no | not supported yet ([#27](https://github.com/fcarlucc/loam/issues/27)) |

Other engines (LM Studio, llama.cpp, MLX) are tested against a stand-in server on both systems: reports with the real
ones are welcome from any computer. So are Firefox and Safari: the browser tests run in Chromium.

## Known issues

- **Linux is experimental** until the table above has reports.
- **Labels are estimates** made from the model's size and your memory. Only a benchmark measures.
- **Benchmarks depend on what else the computer is doing.** Close heavy programs, and look at the range and not only
  at the median.
- **One benchmark at a time**: two tabs can run one each, and both results come out too low. Nothing prevents it yet.
- **An older Ollama** doesn't say how much of a prompt it reused: with some models (Llama 3.2) the reading speed of the
  short prompt is then too high. The long prompt of the *Extended* mode is right.
- **The blind comparison hides the names in the page**, not in the browser's developer tools.
- **Small models that reason** can think for a minute or more on a simple question.
- **Models bigger than the free memory** make the whole computer slow, not only Loam.
- **`npm run dev` on a slow computer** can miss some routes while it starts and answer 404. Stop it and start it
  again. It is a problem of the development server: a production build doesn't have it.
- **No sign-in and no encryption of its own**: the app answers only on this computer, and chats are kept in a plain
  SQLite file. See [SECURITY.md](../SECURITY.md).
