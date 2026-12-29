import { exportChat } from "@/lib/db";
import { jsonError } from "@/lib/http";

// A chat with everything it holds (every version, its files), as it is written in a file (lib/chat-file.ts).
export async function GET(_request: Request, ctx: RouteContext<"/api/chats/[id]/export">) {
  const id = Number((await ctx.params).id);
  const chat = Number.isSafeInteger(id) ? exportChat(id) : null;
  return chat ? Response.json(chat, { headers: { "Cache-Control": "no-store" } }) : jsonError("Chat not found", 404);
}
