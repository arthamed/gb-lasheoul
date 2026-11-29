import { isScalingAction, type ActionType } from "../domain";

export type Role = "affiliate_specialist" | "manager" | "owner";

export class RoleDenied extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoleDenied";
  }
}

export function roleFor(openId: string, map: Record<string, Role>): Role | null {
  return map[openId] ?? null;
}

/**
 * Sample sends and follow-up chats: Affiliate Specialist, Manager, or Owner.
 * Scaling (special commission, reward/challenge, exclusive collab, extra samples): Manager or Owner.
 */
export function assertCanApprove(role: Role | null, action: ActionType): void {
  if (!role) {
    throw new RoleDenied("open_id tidak ada di LARK_ROLE_MAP");
  }
  if (action === "sync_job" || action === "guardrail") {
    throw new RoleDenied("aksi ini bukan kartu approval");
  }
  if (isScalingAction(action)) {
    if (role !== "manager" && role !== "owner") {
      throw new RoleDenied("aksi scaling butuh role Manager atau Owner");
    }
    return;
  }
  if (role === "affiliate_specialist" || role === "manager" || role === "owner") return;
  throw new RoleDenied("role tidak dikenal");
}

export function assertCanStop(role: Role | null): void {
  if (!role) throw new RoleDenied("open_id tidak ada di LARK_ROLE_MAP");
}

export function assertCanStart(role: Role | null): void {
  if (role !== "manager" && role !== "owner") {
    throw new RoleDenied("menghidupkan agent butuh role Manager atau Owner");
  }
}
