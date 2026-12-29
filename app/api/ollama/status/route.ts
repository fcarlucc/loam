import { resolveOllama } from "@/lib/engines";
import { storageProblem } from "@/lib/storage";

export async function GET(request: Request) {
  const engine = resolveOllama(new URL(request.url).searchParams.get("engine") ?? undefined);
  if (engine instanceof Response) return engine;
  const status = await engine.status();
  // Stopped because the disk with the models isn't there: said where the status is shown.
  const problem = !status.running && engine.config.builtin ? storageProblem() : null;
  return Response.json(problem ? { ...status, problem } : status);
}
