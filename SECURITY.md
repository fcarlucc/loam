# Security and privacy

This app exists so that your chats never leave your computer. This page says what that promise covers, how it is
enforced, and how to report a problem.

## The promise

- **Your chats stay on your machine.** Messages, attachments and settings are stored in a local SQLite database, in
  a folder of your user account that the app creates for you alone (see "Data and configuration" in the README).
  Nothing is sent to a server, there is no account, no telemetry and no analytics.
- **Only you can reach the app.** The server listens on `127.0.0.1`, so other devices on your network can't connect.
  When the app runs Ollama itself, Ollama is bound to the loopback too, and the app's power switch reaches the
  launcher through a socket file in a folder only your user can open, not through the network.
- **Other websites can't use it.** The API rejects requests whose `Host` isn't local (DNS rebinding) and changes that
  don't come from the app's own page (CSRF).
- **Replies can't phone home.** Images in model replies are shown as links and never loaded automatically. Math and
  Mermaid diagrams are drawn by libraries bundled with the app; a diagram is cleaned of images, outside links and
  styles that point elsewhere before it is shown, and the page's Content Security Policy makes the browser refuse
  anything from anywhere but the app (images, fonts, styles, media, fetches, frames, workers), whatever a reply
  contains.
- **A preview runs in a box.** A page a model wrote runs only when you press Preview, in a sandboxed frame with an origin of
  its own: it can't read the app, its API or its storage, open windows, or go to another address, and a Content Security
  Policy of its own refuses every request (see the limits below for what isn't a request). Browser tests try each way out.
  Markdown and CSV need no box: they are shown as text, like the replies, and nothing in them runs.
- **Deleted means deleted.** Deleting a chat also wipes its text from the database files (SQLite `secure_delete`).
- **A backup is yours to keep safe.** The file isn't encrypted, and neither is the copy a restore keeps of what it
  replaces, in `backups/` inside the data folder: deleting a chat doesn't reach either. A file to restore is checked
  before anything changes, and an engine it brings still follows the rule on other machines below.
- **Temporary chats leave no trace.** A temporary chat is never written to the database: the page holds it in memory
  and it is gone once you leave it. Its notifications don't quote it.
- **Comparisons aren't kept.** Questions and answers of a comparison are saved only if you go on with one as a chat. Votes
  of the blind one are kept only if you ask, as the two models, your choice and the date.
- **A benchmark card is made in the page and uploaded nowhere.** It names your hardware only if you tick the box, and
  never your user name, file paths or chats.

The only outbound connections are to the engines you configured (Ollama, LM Studio, llama.cpp, MLX…), which must be
on this machine (`localhost`, `127.0.0.1` or `[::1]`) unless you start the app with `ALLOW_REMOTE_ENGINES=1`, and
the ones you ask for (downloading a model through Ollama, or `loam --check-update`, which asks the npm registry for the
latest version's number). Loam never looks for updates by itself, and the checks Next.js would make for its own (new
versions, security advisories) are off. Next.js still fetches the Geist font files once when it compiles; the npm
package comes compiled, with the fonts inside.

## How it is checked

The promise is tested, not just stated. `npm run test:api` starts the app as a user would, with a throwaway database and
a fake Ollama and a fake OpenAI-compatible server, and checks the loopback-only binding, the `Host` and `Origin`
guards on every API route (new routes included), that engine URLs on other machines are refused, that the page sends
its Content Security Policy, that deleted chats are gone from the files, and that a temporary chat writes nothing.
The browser tests (`npm run test:ui`) fail if the page requests anything outside the app, among them replies whose
math and diagrams point elsewhere. The tests run on every push (see the CI badge in the README).

## Known limits

- In a preview, browsers may not refuse by policy a direct connection to another computer (WebRTC) or one opened ahead of
  time (`preconnect`). Loam takes away what makes them, but a page written on purpose might get around it: it could then
  send out what is in the page itself, never your chats.
- A page saved as a file keeps the policy that refuses requests, but once you open it, it is a page in your browser like
  any other: a link or a script in it can take you to another address. Open what you would trust.
- A CSV is saved as the model wrote it. A spreadsheet may take a cell that starts with `=` for a formula: look at a table
  before you let the spreadsheet update links or run anything.
- Ollama's own API (port 11434) also listens on the loopback only, but by default Ollama lets any page served from
  `localhost` call it directly (`OLLAMA_ORIGINS`). Another local web app could use your models; this app can't change
  that. The same goes for the other engines' servers: how they are exposed is up to them.
- With `ALLOW_REMOTE_ENGINES=1`, messages sent to a remote engine leave this machine, over whatever connection that
  engine's URL uses. The app marks such engines as remote; it can't make the connection private.
- A temporary chat is only temporary in this app. The engine still sees it, like any chat: it may keep it in memory
  while the model stays loaded, or in its own logs if you turned them on.
- If the app's process is killed with `kill -9`, it can't stop an Ollama run as Homebrew's service, which keeps
  running until you stop it (`brew services stop ollama`). An `ollama serve` started by the app is still ended.
- Anyone with access to your user account can read the database file, like any other file you own.

## Reporting a vulnerability

Please report security issues privately through GitHub: **Security → Report a vulnerability** on this repository.
Don't open a public issue for them. You will get an answer within a few days.
