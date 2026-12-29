// Starts Ollama, then Next (reachable from this machine only), and stops Ollama when Next ends: see
// scripts/launch.mjs. With --no-ollama it only starts Next, leaving Ollama alone.
import { createRequire } from "node:module";
import { launch, log, NO_VERSION_CHECK } from "./launch.mjs";
import { freePort } from "./ports.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2).filter((a) => a !== "--no-ollama");

// The port passed with -p / --port, if any.
function portFromArgs() {
  const i = args.findIndex((a) => a === "-p" || a === "--port");
  if (i >= 0) return Number(args[i + 1]);
  const inline = args.find((a) => a.startsWith("--port="));
  return inline ? Number(inline.slice("--port=".length)) : undefined;
}

await launch({
  noOllama: process.argv.includes("--no-ollama"),
  async server(env) {
    // Bind to localhost unless a hostname was passed explicitly: chats must not be reachable from the network.
    const hasHost = args.some((a) => a === "-H" || a === "--hostname" || a.startsWith("--hostname="));
    const extra = hasHost ? [] : ["-H", "127.0.0.1"];
    let port = portFromArgs();
    if (port === undefined) {
      port = await freePort(Number(process.env.PORT) || 3000);
      extra.push("-p", String(port));
      log(`Open http://localhost:${port}`);
    }
    const nextBin = require.resolve("next/dist/bin/next");
    return { args: [nextBin, "dev", ...extra, ...args], options: { stdio: ["inherit", "inherit", "inherit"], env: { ...env, ...NO_VERSION_CHECK } } };
  },
});
