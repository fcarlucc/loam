// Unloads every model an Ollama holds in memory, without stopping it: node ollama-unload.mjs <url>
// Prints how many were unloaded. The launcher runs it on exit for an Ollama it didn't start (scripts/ollama.mjs).
const url = process.argv[2];
let count = 0;
try {
  const res = await fetch(`${url}/api/ps`, { signal: AbortSignal.timeout(2000) });
  const { models = [] } = await res.json();
  await Promise.all(
    models.map(async ({ name }) => {
      const done = await fetch(`${url}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: name, keep_alive: 0 }),
        signal: AbortSignal.timeout(5000),
      });
      if (done.ok) count++;
    }),
  );
} catch {}
console.log(count);
