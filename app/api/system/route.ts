import os from "node:os";
import type { SystemInfo } from "@/lib/types";

// This computer's chip and memory, for model recommendations, and its system, for what the page calls it.
export async function GET() {
  // Where the system doesn't name the chip (Linux on ARM), Node says "unknown".
  const chip = os.cpus()[0]?.model?.trim();
  const info: SystemInfo = { chip: chip && chip !== "unknown" ? chip : null, memoryBytes: os.totalmem(), platform: process.platform };
  return Response.json(info);
}
