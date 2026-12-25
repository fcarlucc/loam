import { engineConfigs, engineFrom, remoteEnginesAllowed } from "@/lib/engines";
import { memoryFor } from "@/lib/catalog";
import { type SizedModel, suggestModel } from "@/lib/first-run";
import { systemInfo } from "@/lib/system";
import type { EngineModels } from "@/lib/types";

// Every engine with its models, for the model picker: offline engines are listed too, with no models.
// `suggested` is the model to start with when none was chosen before.
export async function GET() {
  const sizes = new Map<string, SizedModel[]>();
  const engines: EngineModels[] = await Promise.all(
    engineConfigs().map(async (config) => {
      const engine = engineFrom(config);
      const { supports } = engine;
      if (config.remote && !remoteEnginesAllowed()) {
        return { ...config, supports, online: false, models: [], error: "Remote engines are off: set ALLOW_REMOTE_ENGINES=1 to use it" };
      }
      try {
        const models = await engine.listModels();
        sizes.set(config.id, models.map((m) => ({ engine: config.id, model: m.name, bytes: m.bytes })));
        return { ...config, supports, online: true, models: models.map((m) => m.name) };
      } catch (e) {
        return { ...config, supports, online: false, models: [], error: e instanceof Error ? e.message : "Unreachable" };
      }
    }),
  );
  // In the engines' own order, whichever answered first.
  const sized = engines.flatMap((e) => sizes.get(e.id) ?? []);
  return Response.json({ engines, suggested: suggestModel(sized, memoryFor(await systemInfo())) });
}
