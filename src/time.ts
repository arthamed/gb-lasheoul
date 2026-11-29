const OFFSET_MS = 7 * 60 * 60 * 1000;

export interface JakartaParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

export function jakartaParts(now: Date): JakartaParts {
  const shifted = new Date(now.getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    ms: shifted.getUTCMilliseconds(),
  };
}

export function jakartaLocalToUtc(parts: JakartaParts): Date {
  return new Date(
    Date.UTC(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second, parts.ms) -
      OFFSET_MS,
  );
}

/** Calendar-day index in Asia/Jakarta. */
export function jakartaDayNumber(date: Date): number {
  const parts = jakartaParts(date);
  return Math.floor(Date.UTC(parts.year, parts.month, parts.day) / 86_400_000);
}

/** Whole calendar days from `from` to `to` in Asia/Jakarta. */
export function calendarDaysAfter(from: Date, to: Date): number {
  return jakartaDayNumber(to) - jakartaDayNumber(from);
}

export function jakartaDayStart(now: Date): Date {
  const parts = jakartaParts(now);
  return jakartaLocalToUtc({ ...parts, hour: 0, minute: 0, second: 0, ms: 0 });
}

/** Next 08:00 or 16:00 Asia/Jakarta strictly after `now`. */
export function nextJakartaSlot(now: Date, hours: number[] = [8, 16]): Date {
  const parts = jakartaParts(now);
  const sorted = [...hours].sort((a, b) => a - b);
  for (const hour of sorted) {
    const candidate = jakartaLocalToUtc({ ...parts, hour, minute: 0, second: 0, ms: 0 });
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  const firstToday = jakartaLocalToUtc({
    ...parts,
    hour: sorted[0] ?? 8,
    minute: 0,
    second: 0,
    ms: 0,
  });
  return new Date(firstToday.getTime() + 86_400_000);
}

export function formatJakartaDate(date: Date): string {
  const parts = jakartaParts(date);
  const month = String(parts.month + 1).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${parts.year}-${month}-${day}`;
}
