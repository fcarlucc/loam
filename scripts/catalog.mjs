// Compares lib/catalog.json with Ollama's public registry (`npm run catalog`), or prints what the registry says
// of the models named, to write a new entry (`npm run catalog -- qwen3.5:9b`). It reads descriptions only: no
// model is downloaded. For contributors, run by hand; the app and the tests never ask the registry.
import { readFileSync } from "node:fs";

const REGISTRY = "https://registry.ollama.ai/v2";
const get = async (path) => {
  const res = await fetch(`${REGISTRY}/${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(res.status === 404 ? "not in the registry" : `the registry answered ${res.status}`);
  return res;
};

async function facts(name) {
  const [path, tag = "latest"] = name.split(":");
  const repo = path.includes("/") ? path : `library/${path}`;
  const manifest = await (await get(`${repo}/manifests/${tag}`)).json();
  const config = await (await get(`${repo}/blobs/${manifest.config.digest}`)).json();
  const license = manifest.layers.find((l) => l.mediaType.endsWith("license"));
  return {
    parameters: config.model_type,
    quantization: config.file_type,
    sizeGb: Math.round(manifest.layers.reduce((sum, l) => sum + l.size, 0) / 1e8) / 10,
    license: license ? (await (await get(`${repo}/blobs/${license.digest}`)).text()).trim().split("\n")[0].trim().slice(0, 80) : "(not given)",
  };
}

const named = process.argv.slice(2);
if (named.length) {
  for (const name of named) console.log(name, await facts(name).catch((e) => e.message));
} else {
  const { models, checked } = JSON.parse(readFileSync(new URL("../lib/catalog.json", import.meta.url), "utf8"));
  const wrong = await Promise.all(
    models.map(async (m) => {
      // The builds for MLX leave some fields empty, and write the quantization in small letters.
      try {
        const now = await facts(m.name);
        return ["parameters", "quantization", "sizeGb"].filter((k) => now[k] && String(m[k]).toUpperCase() !== String(now[k]).toUpperCase()).map((k) => `${m.name}: ${k} is ${now[k]} in the registry, ${m[k]} here`);
      } catch (e) {
        return [`${m.name}: ${e.message}`];
      }
    }),
  );
  const lines = wrong.flat();
  console.log(lines.length ? lines.join("\n") : `All ${models.length} models match the registry (last checked on ${checked}: update "checked" in lib/catalog.json).`);
  process.exitCode = lines.length ? 1 : 0;
}
