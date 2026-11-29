export type RpaBlockReason = "login_expired" | "captcha" | "structure_changed";

export interface PageSnapshot {
  url: string;
  title: string;
  bodyText: string;
  hasResultTable: boolean;
}

export function classifyKalodataPage(
  page: PageSnapshot,
): { ok: true } | { ok: false; reason: RpaBlockReason; detail: string } {
  const url = page.url.toLowerCase();
  const text = `${page.title}\n${page.bodyText}`.toLowerCase();

  if (/captcha|recaptcha|hcaptcha|verify you are human|slider|geser untuk verifikasi/.test(text)) {
    return { ok: false, reason: "captcha", detail: "halaman menampilkan captcha" };
  }

  const loginUrl = /\/login|\/signin|\/sign-in/.test(url);
  const loginWall = /password|kata sandi/.test(text) && /log\s?in|sign\s?in|masuk/.test(text);
  if (loginUrl || loginWall) {
    return { ok: false, reason: "login_expired", detail: "sesi login Kalodata tidak berlaku" };
  }

  if (!page.hasResultTable) {
    return { ok: false, reason: "structure_changed", detail: "penanda tabel hasil tidak ditemukan" };
  }

  return { ok: true };
}

/**
 * IDR amounts on Kalodata may use dot thousands (1.250.000) or a plain number.
 * Returns null when the text is not a number, so the sync leaves the old value.
 */
export function parseMetric(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let cleaned = trimmed.replace(/rp\.?\s*/gi, "").replace(/\s/g, "");
  if (!/^[\d.,]+$/.test(cleaned)) return null;
  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");
  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    const decimalSep = lastDot > lastComma ? "." : ",";
    const thousandsSep = decimalSep === "." ? "," : ".";
    cleaned = cleaned.replaceAll(thousandsSep, "");
    if (decimalSep === ",") cleaned = cleaned.replace(",", ".");
  } else if (hasDot || hasComma) {
    const sep = hasDot ? "." : ",";
    const parts = cleaned.split(sep);
    const grouped = parts.length > 1 && parts.slice(1).every((part) => part.length === 3);
    if (grouped) cleaned = parts.join("");
    else if (sep === ",") cleaned = cleaned.replace(",", ".");
  }
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}
