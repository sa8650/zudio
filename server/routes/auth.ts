import { Hono } from "hono";
import { isProduction, type AppEnv, type Ctx } from "../env";
import { decoyHash, hashPassword, keyedHash, needsRehash, newId, safeEqualText, verifyPassword } from "../lib/crypto";
import { background, emailGap, sendEmail, templates } from "../lib/email";
import { AppError, badRequest, conflict, notConfigured } from "../lib/errors";
import { auditStmt } from "../lib/audit";
import { clearLimit, limit } from "../lib/ratelimit";
import { clearSessionCookie, createSession, csrfToken } from "../lib/session";
import { email, otp, password, readBody, text, optionalPhone, z } from "../lib/validate";
import { adoptGuestCart } from "../services/cart";
import { consumeOtp, issueOtp, OTP_MINUTES } from "../services/otp";
import { getSettings } from "../lib/settings";

export const auth = new Hono<AppEnv>();

interface UserRow { id: string; email: string; full_name: string; password_hash: string; email_verified_at: number | null; status: string; password_changed_at: number | null }
const findUser = (c: Ctx, address: string) =>
  c.var.db.one<UserRow>("SELECT id, email, full_name, password_hash, email_verified_at, status, password_changed_at FROM users WHERE email = ?", address);

async function assertEmailDelivery(c: Ctx): Promise<void> {
  if (isProduction(c.env) && (await emailGap(c))) throw notConfigured("New accounts and password recovery are unavailable until email delivery is configured.");
}

/** Who is signed in, what they may do, and the CSRF token for later requests. Safe to call for guests. */
auth.get("/session", async (c) => {
  const user = c.var.user;
  const { site, shop } = await getSettings(c.var.db);
  const brand = { siteName: site.identity.siteName, tagline: site.identity.tagline, currency: shop.currency };
  if (!user) return c.json({ user: null, csrfToken: await keyedHash(c.env, "csrf-guest", c.var.ipHash), brand, cartCount: 0 });
  const cart = await c.var.db.one<{ n: number }>("SELECT COALESCE(SUM(ci.quantity), 0) n FROM cart_items ci JOIN carts k ON k.id = ci.cart_id WHERE k.user_id = ?", user.id);
  return c.json({
    user: {
      id: user.id, email: user.email, fullName: user.fullName, phone: user.phone,
      staff: Boolean(user.permissions?.length), roleName: user.roleName, permissions: user.permissions ?? [],
    },
    csrfToken: await csrfToken(c, user.sessionId), brand, cartCount: cart?.n ?? 0,
  });
});

auth.post("/register", async (c) => {
  const body = await readBody(c, z.object({ fullName: text("Full name", 2, 100), email, password, phone: optionalPhone, acceptTerms: z.literal(true, { error: "Accept the terms to create an account." }) }));
  await limit(c, "register", body.email);
  await assertEmailDelivery(c);
  await limit(c, "otp_cooldown", body.email);
  await limit(c, "otp_send", body.email);
  const existing = await findUser(c, body.email);
  const hash = await hashPassword(c.env, body.password);
  const now = Date.now();
  const reply = c.json({ next: "verify_email", email: body.email, expiresInMinutes: OTP_MINUTES }, 201);

  if (existing?.email_verified_at) {
    // The response is identical either way; only the mailbox owner learns the account exists.
    background(c, () => sendEmail(c, existing.email, existing.full_name, "resetPassword", {
      subject: "You already have an account", heading: "You already have an account",
      lines: [`Hello ${existing.full_name},`, "Someone tried to create an account with this address. You can sign in, or reset your password if you forgot it."],
      action: { label: "Sign in", path: "/login" }, footnote: "If this was not you, no action is needed.",
    }));
    return reply;
  }
  const userId = existing?.id ?? newId("usr");
  if (existing) await c.var.db.run("UPDATE users SET full_name = ?, phone = ?, password_hash = ?, updated_at = ? WHERE id = ? AND email_verified_at IS NULL", body.fullName, body.phone || null, hash, now, userId);
  else await c.var.db.run("INSERT INTO users (id, email, full_name, phone, password_hash, password_changed_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", userId, body.email, body.fullName, body.phone || null, hash, now, now, now);
  await issueOtp(c, { id: userId, email: body.email, full_name: body.fullName }, "verify_email");
  return reply;
});

auth.post("/verify-email", async (c) => {
  const body = await readBody(c, z.object({ email, code: otp }));
  await limit(c, "otp_verify", body.email);
  const user = await findUser(c, body.email);
  await consumeOtp(c, user && !user.email_verified_at ? user.id : null, "verify_email", body.code);
  const now = Date.now();
  await c.var.db.run("UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?", now, now, user!.id);
  await createSession(c, user!.id);
  return c.json({ ok: true, cartMerged: await adoptGuestCart(c, user!.id) });
});

auth.post("/resend-code", async (c) => {
  const body = await readBody(c, z.object({ email, purpose: z.enum(["verify_email", "reset_password"]) }));
  await assertEmailDelivery(c);
  await limit(c, "otp_cooldown", body.email);
  await limit(c, "otp_send", body.email);
  const user = await findUser(c, body.email);
  const eligible = user?.status === "active" && (body.purpose === "verify_email" ? !user.email_verified_at : Boolean(user.email_verified_at));
  if (eligible) background(c, () => issueOtp(c, user, body.purpose));
  return c.json({ ok: true, cooldownSeconds: 60 });
});

auth.post("/login", async (c) => {
  const body = await readBody(c, z.object({ email, password: z.string().min(1, "Enter your password.").max(128) }));
  await limit(c, "login", body.email);
  const user = await findUser(c, body.email);
  const valid = await verifyPassword(user?.password_hash ?? (await decoyHash(c.env)), body.password);
  if (!user || !valid) throw new AppError(401, "INVALID_CREDENTIALS", "The email or password is not correct.");
  if (user.status !== "active") throw new AppError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support for help.");
  if (!user.email_verified_at) {
    try {
      await limit(c, "otp_cooldown", body.email);
      await limit(c, "otp_send", body.email);
      await issueOtp(c, user, "verify_email");
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
    }
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Verify your email before signing in. Enter the code we sent you.", { email: user.email });
  }
  if (needsRehash(c.env, user.password_hash)) await c.var.db.run("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(c.env, body.password), user.id);
  await clearLimit(c, "login", body.email);
  await createSession(c, user.id);
  return c.json({ ok: true, cartMerged: await adoptGuestCart(c, user.id) });
});

auth.post("/logout", async (c) => {
  if (c.var.user) await c.var.db.run("UPDATE user_sessions SET revoked_at = ? WHERE id = ?", Date.now(), c.var.user.sessionId);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.post("/forgot-password", async (c) => {
  const body = await readBody(c, z.object({ email }));
  await assertEmailDelivery(c);
  await limit(c, "otp_cooldown", body.email);
  await limit(c, "otp_send", body.email);
  const user = await findUser(c, body.email);
  if (user?.status === "active" && user.email_verified_at) background(c, () => issueOtp(c, user, "reset_password"));
  return c.json({ ok: true, message: "If an account uses this address, a six-digit code is on its way.", expiresInMinutes: OTP_MINUTES });
});

/** The ticket is bound to the password it replaces, so it stops working once used. */
const resetTicket = (c: Ctx, user: UserRow, expires: number) => keyedHash(c.env, "reset-ticket", `${user.id}:${expires}:${user.password_hash}`);

auth.post("/verify-reset-code", async (c) => {
  const body = await readBody(c, z.object({ email, code: otp }));
  await limit(c, "otp_verify", body.email);
  const user = await findUser(c, body.email);
  await consumeOtp(c, user?.id ?? null, "reset_password", body.code);
  const expires = Date.now() + 10 * 60_000;
  return c.json({ resetToken: `${expires}.${await resetTicket(c, user!, expires)}` });
});

auth.post("/reset-password", async (c) => {
  const body = await readBody(c, z.object({ email, resetToken: z.string().max(200), password }));
  await limit(c, "otp_verify", body.email);
  const user = await findUser(c, body.email);
  const [exp = "", signature = ""] = body.resetToken.split(".");
  if (!user || user.status !== "active" || Number(exp) < Date.now() || !safeEqualText(signature, await resetTicket(c, user, Number(exp)))) {
    throw badRequest("This reset request has expired. Start again.", "RESET_EXPIRED");
  }
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?", await hashPassword(c.env, body.password), now, now, user.id),
    c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", now, user.id),
  ]);
  await clearLimit(c, "login", body.email);
  background(c, () => sendEmail(c, user.email, user.full_name, "passwordChanged", templates.passwordChanged(user.full_name)));
  return c.json({ ok: true });
});

/**
 * Creates the first owner, once, with the deployment's setup token. It does not depend on email.
 * Every write is conditional on there being no owner yet, so a request that loses a race writes nothing.
 */
auth.post("/admin-setup", async (c) => {
  const { db, user } = c.var;
  const FIRST = "NOT EXISTS (SELECT 1 FROM admin_members WHERE role_id = 'role_owner')";
  const exists = () => new AppError(409, "ADMIN_EXISTS", "An owner account already exists. Ask the owner to add you as staff.");
  if (!(await db.one<{ first: number }>(`SELECT ${FIRST} first`))?.first) throw exists();
  const expected = c.env.ADMIN_SETUP_TOKEN?.trim() ?? "";
  if (expected.length < 16) throw notConfigured("Add the ADMIN_SETUP_TOKEN secret (16 characters or more) before creating the owner account.");
  const setup = z.object({ token: z.string().min(1, "Enter the setup token.").max(200) });
  const account = user ? null : await readBody(c, setup.extend({ fullName: text("Full name", 2, 100), email, password }));
  const { token } = account ?? (await readBody(c, setup));
  if (!safeEqualText(token.trim(), expected)) throw new AppError(403, "SETUP_TOKEN", "That setup token is not correct.");

  const now = Date.now();
  const existing = account && (await findUser(c, account.email));
  if (existing?.email_verified_at) throw conflict("An account already uses this email. Sign in with it, then open this page again.", "ACCOUNT_EXISTS");
  const userId = user?.id ?? existing?.id ?? newId("usr");
  const IS_OWNER = "EXISTS (SELECT 1 FROM admin_members WHERE user_id = ?1 AND role_id = 'role_owner')";
  const contactEmail = account?.email ?? user!.email;
  const [, granted] = await db.batch([
    account
      ? db.stmt(
          `INSERT INTO users (id, email, full_name, password_hash, password_changed_at, email_verified_at, created_at, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?5, ?5 WHERE ${FIRST}
           ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name, password_hash = excluded.password_hash, password_changed_at = excluded.password_changed_at, email_verified_at = excluded.email_verified_at, updated_at = excluded.updated_at`,
          userId, account.email, account.fullName, await hashPassword(c.env, account.password), now)
      : db.stmt("SELECT 1"),
    db.stmt(`INSERT INTO admin_members (user_id, role_id, granted_by, created_at) SELECT ?1, 'role_owner', ?1, ?2 WHERE ${FIRST}`, userId, now),
    db.stmt(`INSERT INTO shop_settings (key, value, updated_by, updated_at) SELECT 'business', json_object('legalName', '', 'address', '', 'phone', '', 'contactEmail', ?2, 'openingHours', 'Saturday to Thursday, 10:00 to 20:00', 'serviceHours', 'Support replies within one working day', 'tradeLicense', '', 'tin', '', 'bin', ''), ?1, ?3 WHERE ${IS_OWNER} ON CONFLICT (key) DO NOTHING`, userId, contactEmail, now),
    auditStmt(db, userId, "security.owner_created", "user", userId, `${contactEmail} became the owner`),
  ]);
  if (!granted!.meta.changes) throw exists();
  if (!user) await createSession(c, userId);
  return c.json({ ok: true });
});

