# Installing Loam

> **The npm package is not on npm yet.** The commands with `npx` and `npm install -g` below will work once it is
> published, and not before. Today Loam is installed from a clone of the repository: see
> [Getting started](../README.md#getting-started).

Loam runs on macOS and Linux. On Windows npm refuses the package (`EBADPLATFORM`): Loam hasn't been tried there yet.
It needs:

- **Node.js 24 or later, or 22 from 22.16 on**, from [nodejs.org](https://nodejs.org) or your package manager.
  Node.js 23 doesn't work: its SQLite has no full-text search.
- At least one engine to run models, such as [Ollama](https://ollama.com): see [Engines](../README.md#engines). Loam
  doesn't install one.

## Install

Once published, to try it without installing:

```bash
npx loam-ai
```

Or to have the `loam` command:

```bash
npm install -g loam-ai
loam
```

If npm answers `EACCES`, its global folder belongs to the administrator. Don't use `sudo`: use `npx`, or a Node.js
installed for your user ([npm's advice](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally)).

The package brings the app already built and everything it needs. Loam opens in your browser, on this computer only.
Ctrl+C in the terminal ends it, and what it does with Ollama is
[the same as from a clone](../README.md#starting-and-stopping-ollama).

## Options

| Option | |
| --- | --- |
| `-p`, `--port <number>` | The port to listen on. Without it: 3000, or the next free one |
| `--no-open` | Don't open the browser (`BROWSER=none` does the same) |
| `--no-ollama` | Leave Ollama alone: don't start it, don't stop it |
| `--check-update` | Ask the npm registry whether there is a newer version, and exit |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Print the options |

The environment variables in the [README](../README.md#data-and-configuration) work too. A relative `LOAM_DATA_DIR`
starts from the folder where you type the command.

## Update

Loam never looks for updates by itself. `loam --check-update` does, when you ask. To update:

```bash
npx loam-ai@latest               # with npx: plain `npx loam-ai` may go on using the version it has
npm install -g loam-ai@latest    # if you installed it
```

Your chats stay where they are. A new version may change the format of the database when it first starts, and an older
Loam then refuses to open it: make a [backup](#back-up) first if you may want to go back.

## Uninstall

```bash
npm uninstall -g loam-ai
```

With `npx` there is nothing to uninstall: the copy it keeps is in npm's cache. Either way your chats are left where
they are: see [Remove your data](#remove-your-data).

## Your data

Chats, attachments and settings are in one folder, which Loam creates for your user only:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Loam` |
| Linux | `$XDG_DATA_HOME/loam` if that variable is set to a full path, otherwise `~/.local/share/loam` |

`LOAM_DATA_DIR` chooses another. The database is `loam.db`. SQLite may keep recent changes next to it, in
`loam.db-wal` and `loam.db-shm`: the three belong together. A `loam.lock`, if there is one, is empty and may stay.

### Back up

From the app: **Back up and restore**, the box at the bottom of the sidebar, saves everything to one file and restores it.
By hand: **stop Loam first** (Ctrl+C in its terminal), then copy the whole folder, not only `loam.db`:

```bash
# macOS
cp -Rp "$HOME/Library/Application Support/Loam" "$HOME/Loam-backup"
# Linux
cp -Rp "${XDG_DATA_HOME:-$HOME/.local/share}/loam" "$HOME/loam-backup"
```

Use a new name for each backup: copying onto a folder that exists puts the copy inside it. To restore, stop Loam, move
the current folder away, and put the backup in its place under the original name.

### Remove your data

Stop Loam and delete the folder above. There is no way back. Models belong to the engine that downloaded them, not to
Loam: delete them there, or in Loam before you uninstall it.

## Moving from a clone to the package

A clone and the package keep chats in the same folder, so with a recent clone there is nothing to do: stop the one and
start the other.

Older versions kept the database in the clone, as `data/ollama-wrap.db`. **The package can't find it there**: it doesn't
know where your clone is. Let the clone move it, before you start the package for the first time:

1. Stop Loam, and copy the clone's `data` folder somewhere safe.
2. In the clone, get the current version and start it once: `git pull`, `npm install`, `npm run dev`. Leave
   `LOAM_DATA_DIR` and `OLLAMA_WRAP_DATA_DIR` unset, or nothing is moved out of the clone.
3. Open the page and check that your chats are there. The terminal says `Your chats moved from … to …`, and
   `data/MOVED.txt` in the clone says where.
4. Stop it. From now on the package finds them.

What to expect of the move:

- It happens once, when the page first asks for your chats, and only if the new folder has no `loam.db` yet. **If it has
  one, that one is used** and the old database stays where it is, unread; the terminal says so. The two are never merged.
- If another program has the old database open, or the move fails, the clone goes on using it where it is and tries
  again at the next start. Don't start the package until the move has worked: it would create an empty `loam.db`, and
  that would keep the old one from being moved.
- On another disk the database is copied and checked before the original is removed.

If you no longer have a working clone, do it by hand: with Loam stopped, and only if the new folder has no `loam.db`,
copy `ollama-wrap.db` into it, together with `ollama-wrap.db-wal` and `ollama-wrap.db-shm` if they are there. The next
start renames it to `loam.db`.

`OLLAMA_WRAP_DATA_DIR`, the old name of `LOAM_DATA_DIR`, still works; `LOAM_DATA_DIR` wins if both are set. A folder
chosen this way is the only place looked at: an `ollama-wrap.db` in it is renamed to `loam.db`.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `Loam needs Node.js 24 or later, or 22 from 22.16 on` | Install a current Node.js, and open a new terminal |
| `EBADPLATFORM` from npm | The package is for macOS and Linux only |
| `Your chats can't be opened`, `written by a newer version of Loam` | An older Loam found the database of a newer one, and left it alone. [Update](#update), or go back to the backup made before |
| `404` or `E404` from npm for `loam-ai` | The package isn't published yet: use a clone |
| `loam: command not found` after a global install | npm's folder isn't on your `PATH`: add the `bin` folder inside what `npm prefix -g` prints |
| `Port … is in use` | Choose another with `--port`, or leave it out |
| `Loam didn't start: its server …` | The lines around it say why. If the computer is just very slow, give it more than 60 seconds: `LOAM_START_TIMEOUT=180 loam` |
| The browser doesn't open | Open the address printed in the terminal yourself. Nothing is opened when the output isn't a terminal |
| Ollama isn't found | Install it, or say where the command is with `LOAM_OLLAMA_BIN` |
| On Linux, models downloaded earlier are missing | They belong to Ollama's system service: start it with `sudo systemctl start ollama`, then Loam |
| Loam stops an Ollama that other programs use (Homebrew) | `loam --no-ollama`, or `LOAM_OLLAMA=external loam` |
| The chats are gone after moving from a clone | They are probably still in the clone: see [above](#moving-from-a-clone-to-the-package) |

## Licenses

Loam is under the [MIT license](../LICENSE). The package also contains the work of others, under their own licenses: all
are listed, with their full text, in the `THIRD_PARTY_LICENSES.md` that comes with it.

One of them isn't as permissive as the rest. The layout of some diagrams is made by
[elkjs](https://github.com/kieler/elkjs), which comes with Mermaid and is under the
[Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). Loam uses it unmodified, and its source code is
[available from its authors](https://github.com/kieler/elkjs/tree/0.9.3).

## Help

For anything else, [open an issue](https://github.com/fcarlucc/loam/issues) with what the terminal says. Please leave
your chats out of it.
