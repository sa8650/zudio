import { hasPermission } from "../../shared/domain";
import { newId } from "./crypto";
import type { Db } from "./db";

/** Staff alerts go to every staff member whose role grants the permission. Each alert is a row per person. */
export async function notifyStaff(db: Db, permission: string, kind: string, title: string, body: string, link: string): Promise<void> {
  const staff = await db.all<{ user_id: string; permissions: string }>(
    "SELECT am.user_id, r.permissions FROM admin_members am JOIN admin_roles r ON r.id = am.role_id");
  const now = Date.now();
  const targets = staff.filter((s) => hasPermission(JSON.parse(s.permissions) as string[], permission));
  if (!targets.length) return;
  await db.batch(targets.map((t) => db.stmt(
    "INSERT INTO notifications (id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?)",
    newId("ntf"), t.user_id, kind, title.slice(0, 120), body.slice(0, 300), link.slice(0, 200), now)));
}

export const notifyUser = (db: Db, userId: string, kind: string, title: string, body: string, link: string): Promise<void> =>
  db.run("INSERT INTO notifications (id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?)",
    newId("ntf"), userId, kind, title.slice(0, 120), body.slice(0, 300), link.slice(0, 200), Date.now()).then(() => undefined);
