import type { Db } from "./db";
import { newId } from "./crypto";

/** Records who changed what. Summaries never contain passwords, codes or payment proof contents. */
export function auditStmt(db: Db, actorId: string | null, action: string, entityType: string, entityId: string, summary: string) {
  return db.stmt(
    "INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, summary, created_at) VALUES (?,?,?,?,?,?,?)",
    newId("aud"), actorId, action, entityType, entityId, summary.slice(0, 300), Date.now(),
  );
}
export async function audit(db: Db, actorId: string | null, action: string, entityType: string, entityId: string, summary: string): Promise<void> {
  await db.run(
    "INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, summary, created_at) VALUES (?,?,?,?,?,?,?)",
    newId("aud"), actorId, action, entityType, entityId, summary.slice(0, 300), Date.now(),
  );
}
