import type { Context } from "hono";
import type { Db } from "./lib/db";

export interface Bindings {
  DB: D1Database;
  STORAGE: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET?: string;
  BREVO_API_KEY?: string;
  /** Only while the first owner account is created. */
  ADMIN_SETUP_TOKEN?: string;
  APP_ENVIRONMENT?: string;
  /** "standard" on a paid Workers plan. Without it, passwords use the settings for the free plan. */
  PASSWORD_HASH_PROFILE?: string;
}

export interface SessionUser {
  sessionId: string;
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  permissions: string[] | null;
  roleName: string | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: Db; user: SessionUser | null; ipHash: string };
};
export type Ctx = Context<AppEnv>;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const isProduction = (env: Bindings): boolean => text(env.APP_ENVIRONMENT) !== "development";

/** The address the visitor used, so links work on pages.dev and on every connected domain. */
export const siteOrigin = (c: Ctx): string => new URL(c.req.url).origin;

export interface ConfigCheck {
  key: string;
  kind: "binding" | "secret" | "variable";
  required: boolean;
  state: "ready" | "missing" | "invalid";
  message: string;
}

/** Describes configuration without ever returning a value. */
export function inspectConfig(env: Bindings, hasOwner: boolean): ConfigCheck[] {
  const secret = text(env.SESSION_SECRET);
  const token = text(env.ADMIN_SETUP_TOKEN);
  const check = (key: string, kind: ConfigCheck["kind"], required: boolean, present: boolean, valid: boolean, ok: string, missing: string, invalid = missing): ConfigCheck => ({
    key, kind, required,
    state: !present ? "missing" : valid ? "ready" : "invalid",
    message: !present ? missing : valid ? ok : invalid,
  });
  return [
    check("DB", "binding", true, Boolean(env.DB), true, "The D1 database is connected.", "The D1 database is not connected. In Cloudflare Pages, open Settings, Bindings, and add it with the name DB."),
    check("STORAGE", "binding", true, Boolean(env.STORAGE), true, "The R2 bucket is connected.", "The R2 bucket is not connected. In Cloudflare Pages, open Settings, Bindings, and add it with the name STORAGE."),
    check("SESSION_SECRET", "secret", true, Boolean(secret), secret.length >= 32, "Protects sign-ins and one-time codes. Keep a copy and do not change it.", "Add a random secret of at least 32 characters.", "SESSION_SECRET must be at least 32 characters."),
    check("BREVO_API_KEY", "secret", true, Boolean(text(env.BREVO_API_KEY)), true, "The Brevo key is set. The sender address is chosen in Site Settings.", "Add an API key from Brevo. Registration, password recovery and order emails need it."),
    ...(hasOwner ? [] : [check("ADMIN_SETUP_TOKEN", "secret", true, Boolean(token), token.length >= 16, "The setup token is set. Remove it once the owner account exists.", "Add a random secret of at least 16 characters. It is needed once, to create the owner account.", "ADMIN_SETUP_TOKEN must be at least 16 characters.")]),
    check("APP_ENVIRONMENT", "variable", false, true, true, isProduction(env) ? "Running in production mode." : "Running in development mode.", ""),
    check("PASSWORD_HASH_PROFILE", "variable", false, true, true, text(env.PASSWORD_HASH_PROFILE) === "standard" ? "Argon2id with 19 MiB, as OWASP recommends." : "Argon2id with 4 MiB, sized for the Workers Free plan.", ""),
  ];
}
