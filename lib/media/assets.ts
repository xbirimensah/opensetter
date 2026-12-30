/**
 * Uploaded media (MediaAsset): one place for the type, size and content
 * checks, used by the upload route and by "add a file by URL".
 */

import { randomBytes } from "crypto";
import { unlink } from "fs/promises";
import { prisma } from "@/lib/db/client";
import { requestGuardedBytes } from "@/lib/ai-setter/providers/guarded-request";
import { assertPublicHttpsUrl } from "@/lib/flows/safe-http";
import { mediaRuleFor, MEDIA_UPLOAD_RULES, type MediaAssetKind } from "@/lib/flows/validate";
import { MAX_MEDIA_BYTES, publicAssetUrl, resolveMediaKey, safeFilename, saveMedia } from "./storage";

const IMPORT_TIMEOUT_MS = 30_000;
/** Share links often answer with a redirect or two; every hop is checked again. */
const IMPORT_MAX_REDIRECTS = 3;

/** An expected refusal, with the HTTP status the upload route answers. */
export class MediaAssetError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "MediaAssetError";
  }
}

/**
 * The id is the only capability guarding the public file URL, so it gets
 * 128 random bits instead of a cuid's timestamp and counter. Shaped like
 * a cuid (c + 25 base36 chars) so it fits everything that expects one.
 */
function generateAssetId(): string {
  const value = BigInt(`0x${randomBytes(16).toString("hex")}`);
  return `c${value.toString(36).padStart(25, "0")}`;
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((value, i) => bytes[offset + i] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** True when the file's first bytes match its declared type. */
function contentMatches(mimeType: string, bytes: Uint8Array): boolean {
  switch (mimeType) {
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "application/pdf":
      return ascii(bytes, 0, Math.min(bytes.length, 1024)).includes("%PDF-");
    case "video/mp4":
    case "video/quicktime":
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a":
      return ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].includes(ascii(bytes, 4, 4));
    case "video/webm":
      return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case "video/ogg":
      return ascii(bytes, 0, 4) === "OggS";
    case "video/avi":
    case "video/x-msvideo":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "AVI ";
    case "audio/wav":
    case "audio/x-wav":
    case "audio/wave":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE";
    case "audio/mpeg":
      return ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "audio/aac":
      return (
        ascii(bytes, 0, 3) === "ID3" ||
        ascii(bytes, 0, 4) === "ADIF" ||
        (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0)
      );
    default:
      return false;
  }
}

export function serializeAsset(asset: {
  id: string;
  kind: MediaAssetKind;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: Date;
}) {
  return {
    id: asset.id,
    kind: asset.kind,
    filename: asset.filename,
    mimeType: asset.mimeType,
    size: asset.size,
    createdAt: asset.createdAt,
    /** Absolute URL Meta fetches. */
    url: publicAssetUrl(asset),
    /** Same file on this origin, for previews in the app. */
    path: `/api/media/${asset.id}/${encodeURIComponent(asset.filename)}`,
  };
}

/** Checks a file against Meta's limits and its own content, then stores it. */
export async function storeMediaAsset(
  workspaceId: string,
  file: { filename: string; mimeType: string | null; bytes: Uint8Array }
) {
  const rule = mediaRuleFor(file.mimeType, file.filename);
  if (!rule) {
    throw new MediaAssetError(
      415,
      "Instagram cannot send this file type. Use PNG or JPEG images, MP4, MOV, WebM, OGG or AVI videos, AAC, M4A, WAV or MP3 audio, or a PDF."
    );
  }
  if (file.bytes.byteLength === 0) throw new MediaAssetError(400, "The file is empty");
  if (file.bytes.byteLength > rule.maxBytes) {
    throw new MediaAssetError(413, `This file is too large. ${MEDIA_UPLOAD_RULES[rule.kind].label}.`);
  }
  if (!contentMatches(rule.mimeType, file.bytes)) {
    throw new MediaAssetError(415, "The file content does not match its type. Export it again and retry.");
  }

  const id = generateAssetId();
  const filename = safeFilename(file.filename);
  const storageKey = `assets/${safeFilename(workspaceId)}/${id}-${filename}`;
  try {
    await saveMedia(storageKey, file.bytes);
  } catch (error) {
    console.error("[media] save failed", { workspaceId, error });
    throw new MediaAssetError(500, "Could not store the file");
  }
  try {
    return await prisma.mediaAsset.create({
      data: {
        id,
        workspaceId,
        kind: rule.kind,
        filename,
        mimeType: rule.mimeType,
        size: file.bytes.byteLength,
        storageKey,
      },
    });
  } catch (error) {
    console.error("[media] record failed", { workspaceId, error });
    await unlink(resolveMediaKey(storageKey)).catch(() => undefined);
    throw new MediaAssetError(500, "Could not store the file");
  }
}

function publicUrl(raw: string): URL {
  try {
    return assertPublicHttpsUrl(raw);
  } catch (error) {
    throw new MediaAssetError(400, error instanceof Error ? error.message : "Invalid URL");
  }
}

/** Downloads a public file. Every redirect target passes the same checks as the first URL. */
async function download(rawUrl: string): Promise<{ url: URL; mimeType: string | null; bytes: Uint8Array }> {
  let url = publicUrl(rawUrl);
  for (let hop = 0; hop <= IMPORT_MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await requestGuardedBytes(url.toString(), {
        method: "GET",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; OpenSetter/1.0)", Accept: "*/*" },
        timeoutMs: IMPORT_TIMEOUT_MS,
        allowPrivate: false,
        maxBytes: MAX_MEDIA_BYTES,
      });
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === "Response too large";
      // The socket error can name internal addresses, so it is only logged.
      console.warn("[media] import failed:", error instanceof Error ? error.message : error);
      throw tooLarge
        ? new MediaAssetError(413, "Files can be at most 25 MB")
        : new MediaAssetError(400, "Could not download the file from this URL. Use a direct, public https link.");
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (!location || !URL.canParse(location, url)) break;
      url = publicUrl(new URL(location, url).toString());
      continue;
    }
    if (response.status !== 200) {
      throw new MediaAssetError(400, `The URL answered with HTTP ${response.status}. Use a direct, public link to the file.`);
    }
    return { url, mimeType: response.headers["content-type"] ?? null, bytes: response.body };
  }
  throw new MediaAssetError(400, "The URL redirects too often. Use a direct link to the file.");
}

/** The last path segment, decoded; a broken escape sequence is kept as it is. */
function filenameFromUrl(url: URL): string {
  const last = url.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Adds a file from a public https URL, with the same rules as an upload. */
export async function importMediaFromUrl(workspaceId: string, rawUrl: string, filename?: string) {
  const file = await download(rawUrl);
  if ((file.mimeType ?? "").toLowerCase().startsWith("text/html")) {
    throw new MediaAssetError(415, "This URL opens a web page, not a file. Use a direct download link.");
  }
  const base = filename?.trim() || filenameFromUrl(file.url) || "file";
  const rule = mediaRuleFor(file.mimeType, base);
  const hasExtension = rule ? MEDIA_UPLOAD_RULES[rule.kind].extensions.some((ext) => base.toLowerCase().endsWith(`.${ext}`)) : true;
  return storeMediaAsset(workspaceId, {
    filename: rule && !hasExtension ? `${base}.${MEDIA_UPLOAD_RULES[rule.kind].extensions[0]}` : base,
    mimeType: file.mimeType,
    bytes: file.bytes,
  });
}
