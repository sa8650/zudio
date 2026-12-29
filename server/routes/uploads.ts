import { Hono } from "hono";
import type { AppEnv } from "../env";
import { AppError, badRequest } from "../lib/errors";
import { authorizeUpload, storeAsset, type UploadPurpose } from "../lib/media";
import { limit } from "../lib/ratelimit";

export const uploads = new Hono<AppEnv>();

const PURPOSES: UploadPurpose[] = ["product", "brand", "banner", "review", "site_logo", "site_icon", "site_social", "payment_proof", "evidence"];

/** One file per request. Permission is checked per purpose; payment proofs are accepted from guests too, rate-limited. */
uploads.post("/", async (c) => {
  await limit(c, "upload", c.var.user?.id ?? undefined);
  const form = await c.req.formData().catch(() => null);
  if (!form) throw badRequest("Send the picture as a form upload.", "UPLOAD_FORM");
  const purpose = String(form.get("purpose") ?? "") as UploadPurpose;
  if (!PURPOSES.includes(purpose)) throw badRequest("Choose what the picture is for.", "UPLOAD_PURPOSE");
  authorizeUpload(c, purpose);
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError(422, "VALIDATION", "Choose a picture to upload.", { fields: { file: "Choose a picture to upload." } });
  const asset = await storeAsset(c, purpose, file);
  return c.json(asset, 201);
});
