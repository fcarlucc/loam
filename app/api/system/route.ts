import { systemInfo } from "@/lib/system";

// This computer's chip, memory and graphics card, for model recommendations, and its system, for what the
// page calls it.
export async function GET() {
  return Response.json(await systemInfo());
}
