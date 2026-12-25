import { listChats } from "@/lib/db";
import { jsonError } from "@/lib/http";

export async function GET() {
  try {
    return Response.json({ chats: listChats() });
  } catch (e) {
    // The first thing the page asks of the database: why it can't be opened (one written by a newer Loam, a folder
    // that can't be written) is said there too, or the chats would only seem to be gone.
    console.error(e);
    return jsonError(e instanceof Error ? e.message : String(e), 500);
  }
}
