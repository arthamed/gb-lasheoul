export type Permission = "read" | "execute";

export function authorize(
  authorization: string | undefined,
  need: Permission,
  tokens: { read: string; execute: string },
): { ok: true } | { ok: false; status: number; error: string } {
  if (!tokens.read || !tokens.execute) {
    return { ok: false, status: 503, error: "OPENBOT_READ_TOKEN dan OPENBOT_EXECUTE_TOKEN wajib diisi" };
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  const token = match?.[1] ?? "";
  if (!token) return { ok: false, status: 401, error: "token kosong" };
  if (need === "execute") {
    if (token !== tokens.execute) return { ok: false, status: 403, error: "token ini tidak boleh mengeksekusi" };
    return { ok: true };
  }
  if (token === tokens.read || token === tokens.execute) return { ok: true };
  return { ok: false, status: 403, error: "token ditolak" };
}
