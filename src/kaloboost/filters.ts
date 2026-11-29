export interface OutreachCandidate {
  nama: string;
  platformId: string;
  followers: number | null;
  gmv: number | null;
  category: string;
}

export interface OutreachFilters {
  category: string;
  followersMin: number | null;
  followersMax: number | null;
  gmvMin: number | null;
}

export type ReplySignal = "replied" | "no_reply" | "unknown";

export function normalizeHandle(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

export function passesFilters(candidate: OutreachCandidate, filters: OutreachFilters): boolean {
  if (filters.category && !candidate.category.toLowerCase().includes(filters.category.toLowerCase())) return false;
  if (filters.followersMin != null && (candidate.followers == null || candidate.followers < filters.followersMin)) return false;
  if (filters.followersMax != null && (candidate.followers == null || candidate.followers > filters.followersMax)) return false;
  if (filters.gmvMin != null && (candidate.gmv == null || candidate.gmv < filters.gmvMin)) return false;
  return true;
}

/** Nano <10k, Micro <50k, Mid <500k, Macro <1m, else KOL. Empty followers stay Micro. */
export function tierFromFollowers(followers: number | null): string {
  if (followers == null) return "Micro";
  if (followers < 10_000) return "Nano";
  if (followers < 50_000) return "Micro";
  if (followers < 500_000) return "Mid";
  if (followers < 1_000_000) return "Macro";
  return "KOL";
}

export function planProspects(
  existingHandles: string[],
  incoming: OutreachCandidate[],
): { create: OutreachCandidate[]; skipped: string[] } {
  const seen = new Set(existingHandles.map(normalizeHandle).filter(Boolean));
  const create: OutreachCandidate[] = [];
  const skipped: string[] = [];
  for (const candidate of incoming) {
    const handle = normalizeHandle(candidate.platformId);
    if (!handle || seen.has(handle)) {
      skipped.push(handle || candidate.platformId);
      continue;
    }
    seen.add(handle);
    create.push({ ...candidate, platformId: handle });
  }
  return { create, skipped };
}

/** Only move a sent reachout forward. Never downgrade Deal or Ditolak. */
export function replyStatus(current: string, signal: ReplySignal): string | null {
  if (signal === "replied") {
    if (current === "Dibalas" || current === "Deal" || current === "Ditolak") return null;
    return "Dibalas";
  }
  if (signal === "no_reply" && current === "Dikirim") return "Tidak Respon";
  return null;
}
