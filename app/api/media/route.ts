import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { MEDIA_UPLOAD_RULES, type MediaAssetKind } from "@/lib/flows/validate";
import { MediaAssetError, serializeAsset, storeMediaAsset } from "@/lib/media/assets";
import { MAX_MEDIA_BYTES } from "@/lib/media/storage";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const LIST_LIMIT = 200;
/** Multipart framing on top of the file itself. */
const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;
const KINDS = Object.keys(MEDIA_UPLOAD_RULES) as MediaAssetKind[];

function jsonError(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/** GET /api/media?kind=IMAGE : the workspace's uploads, newest first. */
export async function GET(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");

  const kindParam = request.nextUrl.searchParams.get("kind");
  const kind = kindParam && KINDS.includes(kindParam as MediaAssetKind) ? (kindParam as MediaAssetKind) : null;

  const assets = await prisma.mediaAsset.findMany({
    where: { workspaceId: context.workspaceId, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: "desc" },
    take: LIST_LIMIT,
  });

  return NextResponse.json(
    { success: true, data: assets.map(serializeAsset) },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/** POST /api/media (multipart, field `file`) : stores one image, video, audio or PDF. */
export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  if (!canManageWorkspace(context.role)) {
    return jsonError(403, "Only owners and admins can upload files");
  }
  const { workspaceId } = context;

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_MEDIA_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return jsonError(413, "Files can be at most 25 MB");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(400, "Send the file as multipart/form-data");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(400, "Attach the file in the \"file\" field");

  if (file.size > MAX_MEDIA_BYTES) return jsonError(413, "Files can be at most 25 MB");

  try {
    const asset = await storeMediaAsset(workspaceId, {
      filename: file.name,
      mimeType: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return NextResponse.json({ success: true, data: serializeAsset(asset) }, { status: 201 });
  } catch (error) {
    if (error instanceof MediaAssetError) return jsonError(error.status, error.message);
    throw error;
  }
}
