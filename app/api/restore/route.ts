import { PIECE_BYTES, startUpload } from "@/lib/restore-upload";

// Restoring a backup, step by step: POST here for an id, then on /api/restore/[id] PUT the file in pieces, POST
// { action: "check" } to know what it holds, POST { action: "restore" } to put it in place. DELETE gives up.
export async function POST() {
  return Response.json({ id: startUpload().id, pieceBytes: PIECE_BYTES }, { status: 201 });
}
