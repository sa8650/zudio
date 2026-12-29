import { hasPermission } from "../../shared/domain";
import type { Bindings, Ctx } from "../env";
import { newId, randomCode } from "./crypto";
import { AppError, badRequest, notFound } from "./errors";
import { requireUser } from "./session";

export type ImageMime = "image/jpeg" | "image/png" | "image/webp";
const EXT: Record<ImageMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Trusts the file contents, never the browser-supplied type. SVG is refused because it can carry script. */
export function sniff(bytes: Uint8Array): { mime: ImageMime; width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) return { mime: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes.length > 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(26, true) >>> 8) };
    if (kind === "VP8L") {
      const b = view.getUint32(21, true);
      return { mime: "image/webp", width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
    if (kind === "VP8 ") return { mime: "image/webp", width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    return null;
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 9 < bytes.length; ) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: "image/jpeg", height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      i += 2 + view.getUint16(i + 2);
    }
    return null;
  }
  return null;
}

export async function readImage(file: unknown, maxBytes: number, minSide = 16): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: ImageMime; width: number; height: number }> {
  if (!(file instanceof File) || file.size === 0) throw badRequest("Choose a file to upload.", "FILE_MISSING");
  if (file.size > maxBytes) throw new AppError(413, "FILE_TOO_LARGE", `The file must be smaller than ${Math.round(maxBytes / 1_048_576 * 10) / 10} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) throw new AppError(415, "FILE_TYPE", "Upload a JPG, PNG or WebP image.");
  if (info.width < minSide || info.height < minSide || info.width > 8000 || info.height > 8000) throw badRequest(`Images must be between ${minSide} and 8000 pixels on each side.`, "IMAGE_DIMENSIONS");
  return { bytes, ...info };
}

/**
 * One bucket holds everything. The first part of the key decides who may read it: only the public
 * folders are served at /media. Payment proofs and return evidence sit under "private" and leave the
 * bucket only after a permission check.
 */
const PUBLIC_FOLDERS = ["product", "brand", "banner", "review", "site"] as const;
export type UploadPurpose = "product" | "brand" | "banner" | "review" | "site_logo" | "site_icon" | "site_social" | "payment_proof" | "evidence";
const FOLDER: Record<UploadPurpose, string> = { product: "product", brand: "brand", banner: "banner", review: "review", site_logo: "site", site_icon: "site", site_social: "site", payment_proof: "private", evidence: "private" };
const isPrivate = (purpose: UploadPurpose): boolean => FOLDER[purpose] === "private";
const MAX_BYTES: Record<UploadPurpose, number> = { product: 5, brand: 2, banner: 5, review: 4, site_logo: 2, site_icon: 1, site_social: 3, payment_proof: 4, evidence: 4 };

/** Who may create each kind of asset. Staff permissions are checked here, not only in the console. */
export function authorizeUpload(c: Ctx, purpose: UploadPurpose): void {
  const user = c.var.user;
  if (purpose === "payment_proof" || purpose === "review") {
    if (purpose === "review") requireUser(c);
    return;
  }
  if (!user) throw new AppError(401, "UNAUTHORIZED", "Sign in to continue.");
  const allowed =
    (purpose === "product" && hasPermission(user.permissions, "catalog.manage")) ||
    (purpose === "brand" && hasPermission(user.permissions, "catalog.manage")) ||
    (purpose === "banner" && hasPermission(user.permissions, "marketing.manage")) ||
    (purpose === "evidence" && hasPermission(user.permissions, "refunds.manage")) ||
    (purpose.startsWith("site_") && hasPermission(user.permissions, "settings.site"));
  if (!allowed) throw new AppError(403, "FORBIDDEN", "Your role does not allow this upload.");
}

export async function storeAsset(c: Ctx, purpose: UploadPurpose, file: unknown) {
  const maxBytes = MAX_BYTES[purpose] * 1_048_576;
  const minSide = purpose === "site_icon" ? 64 : 16;
  const image = await readImage(file, maxBytes, minSide);
  if (purpose === "site_icon" && image.mime !== "image/png") throw badRequest("Icons must be PNG files.", "ICON_TYPE");
  if (purpose === "site_icon" && image.width !== image.height) throw badRequest("Icons must be square.", "ICON_SHAPE");
  const id = newId("med");
  const priv = isPrivate(purpose);
  const key = `${FOLDER[purpose]}/${new Date().toISOString().slice(0, 7)}/${randomCode(26).toLowerCase()}.${EXT[image.mime]}`;
  await c.env.STORAGE.put(key, image.bytes, { httpMetadata: { contentType: image.mime } });
  await c.var.db.run(
    "INSERT INTO media_assets (id, owner_id, purpose, bucket, object_key, thumb_key, mime, byte_size, width, height, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    id, c.var.user?.id ?? null, purpose, priv ? "private" : "public", key, null, image.mime, image.bytes.length, image.width, image.height, Date.now(),
  );
  return { id, url: priv ? null : `/media/${key}`, mime: image.mime, width: image.width, height: image.height };
}

/** Streams a private asset. Callers must authorise first. */
export async function servePrivateAsset(c: Ctx, assetId: string | null): Promise<Response> {
  const asset = assetId ? await c.var.db.one<{ object_key: string; mime: string }>("SELECT object_key, mime FROM media_assets WHERE id = ? AND bucket = 'private'", assetId) : null;
  const object = asset && (await c.env.STORAGE.get(asset.object_key));
  if (!asset || !object) throw notFound("File");
  return new Response(object.body, { headers: privateFileHeaders(asset.mime) });
}
export const privateFileHeaders = (mime: string): HeadersInit => ({
  "content-type": mime,
  "content-disposition": "inline",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
});

/** Public media with immutable, unguessable keys. */
export async function servePublicMedia(env: Bindings, request: Request, key: string): Promise<Response> {
  if (!(PUBLIC_FOLDERS as readonly string[]).includes(key.split("/")[0]!) || !/^\w+\/[\w./-]+$/.test(key) || key.includes("..")) return new Response("Not found", { status: 404 });
  const object = await env.STORAGE.get(key, { onlyIf: request.headers });
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers({ etag: object.httpEtag, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
  object.writeHttpMetadata(headers);
  return "body" in object && object.body ? new Response(object.body, { headers }) : new Response(null, { status: 304, headers });
}

/**
 * Every table that can point at a media asset. An uploaded file is removed from the bucket only when
 * none of these point at it, so an image still used by a product or an old order is never deleted.
 */
const ASSET_REFERENCES: [string, string][] = [
  ["products", "primary_image_id"], ["product_images", "asset_id"], ["product_variants", "image_asset_id"],
  ["brands", "logo_asset_id"], ["homepage_banners", "image_asset_id"], ["review_images", "asset_id"],
  ["payments", "proof_asset_id"], ["return_requests", "evidence_asset_id"],
];
const referencedClause = ASSET_REFERENCES.map(([table, column]) => `EXISTS (SELECT 1 FROM ${table} WHERE ${table}.${column} = media_assets.id)`).join(" OR ");

/** Deletes assets once nothing references them. Missing objects are fine; failures are logged, never thrown. */
export async function deleteUnusedAssets(c: Ctx, assetIds: Iterable<string | null | undefined>): Promise<number> {
  const { db } = c.var;
  const ids = [...new Set([...assetIds].filter((v): v is string => Boolean(v)))];
  let removed = 0;
  for (const id of ids) {
    const asset = await db.one<{ object_key: string; thumb_key: string | null }>("SELECT object_key, thumb_key FROM media_assets WHERE id = ?", id);
    if (!asset) continue;
    await db.run(`DELETE FROM media_assets WHERE id = ? AND NOT (${referencedClause})`, id);
    if (await db.one("SELECT 1 FROM media_assets WHERE id = ?", id)) continue;
    removed += 1;
    const keys = [asset.object_key, asset.thumb_key].filter((v): v is string => Boolean(v));
    try { await c.env.STORAGE.delete(keys); } catch (err) { console.error("Could not delete unused image objects", err); }
  }
  return removed;
}

/** Removes uploads that were never attached (abandoned forms) once they are old enough that no open form can still need them. */
export async function sweepUnusedAssets(c: Ctx, olderThan: number, limit = 200): Promise<number> {
  const candidates = await c.var.db.all<{ id: string }>(
    `SELECT id FROM media_assets WHERE created_at < ? AND NOT (${referencedClause}) ORDER BY created_at LIMIT ?`, olderThan, limit);
  return deleteUnusedAssets(c, candidates.map((x) => x.id));
}

/** Confirms every asset was uploaded for this use. Owner-less uploads (guests, public forms) are accepted only for their own purpose. */
export async function assertAssets(c: Ctx, ids: (string | null | undefined)[], purposes: UploadPurpose[]): Promise<void> {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!wanted.length) return;
  const row = await c.var.db.one<{ n: number }>(
    `SELECT COUNT(*) n FROM media_assets WHERE id IN (SELECT value FROM json_each(?)) AND purpose IN (SELECT value FROM json_each(?))`,
    JSON.stringify(wanted), JSON.stringify(purposes),
  );
  if (row?.n !== wanted.length) throw badRequest("One of the uploaded files is not available. Upload it again.", "ASSET_INVALID");
}

export const mediaUrl = (key: string | null | undefined): string | null => (key ? `/media/${key}` : null);
