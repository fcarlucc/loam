import { BackupError, inspectBackup } from "@/lib/backup";
import { restoreFrom } from "@/lib/db";
import { generations } from "@/lib/generations";
import { jsonError, readJson } from "@/lib/http";
import { addPiece, dropUpload, getUpload, PIECE_BYTES } from "@/lib/restore-upload";

const uploadFrom = async (ctx: RouteContext<"/api/restore/[id]">) => getUpload((await ctx.params).id);
const GONE = "This restore is no longer in progress: choose the file again";

// The next piece of the file. X-Offset is where it goes, so that a piece lost or sent twice can't pass unnoticed.
export async function PUT(request: Request, ctx: RouteContext<"/api/restore/[id]">) {
  const piece = new Uint8Array(await request.arrayBuffer());
  const upload = await uploadFrom(ctx);
  if (!upload) return jsonError(GONE, 404);
  if (upload.checked || !piece.length || piece.length > PIECE_BYTES || request.headers.get("x-offset") !== String(upload.size)) return jsonError("Invalid piece", 400);
  addPiece(upload, piece);
  return Response.json({ size: upload.size });
}

export async function POST(request: Request, ctx: RouteContext<"/api/restore/[id]">) {
  const { action } = await readJson(request);
  const upload = await uploadFrom(ctx);
  if (!upload) return jsonError(GONE, 404);
  if (action === "check" && !upload.checked) {
    try {
      const summary = inspectBackup(upload.file);
      upload.checked = true;
      return Response.json({ summary });
    } catch (e) {
      dropUpload();
      if (e instanceof BackupError) return jsonError(e.message, 400);
      throw e;
    }
  }
  if (action === "restore" && upload.checked) {
    // A reply being written belongs to a chat that is about to be replaced.
    if (generations.size) return jsonError("A reply is still being written: wait for it to finish, or stop it, then try again", 409);
    try {
      const copy = restoreFrom(upload.file);
      dropUpload();
      return Response.json({ copy });
    } catch (e) {
      console.error(e);
      return jsonError(e instanceof BackupError ? e.message : `The restore failed (${e instanceof Error ? e.message : String(e)}). Nothing was changed`, 500);
    }
  }
  return jsonError("Invalid request", 400);
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/restore/[id]">) {
  if (await uploadFrom(ctx)) dropUpload();
  return Response.json({ ok: true });
}
