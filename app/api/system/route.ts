import { systemInfo } from "@/lib/system";

// This computer's chip, memory and graphics card, for model recommendations, and its system, for what the
// page calls it. `ollamaMissing` is there when the launcher looked for Ollama and didn't find it (see
// scripts/ollama.mjs), for the guide of the first run.
export async function GET() {
  return Response.json({ ...(await systemInfo()), ...(process.env.LOAM_OLLAMA_MISSING === "1" ? { ollamaMissing: true } : {}) });
}
