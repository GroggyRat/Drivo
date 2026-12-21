const DEFAULT_TZ = "Pacific/Fiji";

function parts(value: string | Date, timeZone: string, options: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  try {
    for (const p of new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).formatToParts(new Date(value))) out[p.type] = p.value;
    if (out.year || out.hour) return out;
  } catch {
    // Older JavaScript engines without time zones: fall back to Fiji time (UTC+12, no daylight saving).
  }
  const d = new Date(new Date(value).getTime() + 12 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, "0");
  return { year: String(d.getUTCFullYear()), month: two(d.getUTCMonth() + 1), day: two(d.getUTCDate()), hour: two(d.getUTCHours()), minute: two(d.getUTCMinutes()) };
}

export function formatTime(value: string | Date | null | undefined, timeZone = DEFAULT_TZ): string {
  if (!value) return "";
  const p = parts(value, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${p.hour}:${p.minute}`;
}

/** DD/MM/YYYY in the company's time zone. */
export function formatDate(value: string | Date | null | undefined, timeZone = DEFAULT_TZ): string {
  if (!value) return "";
  const p = parts(value, timeZone, { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${p.day}/${p.month}/${p.year}`;
}

/** Today's date (YYYY-MM-DD) in a time zone, for queries. */
export function todayIn(timeZone = DEFAULT_TZ): string {
  const p = parts(new Date(), timeZone, { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatDistance(metres: number | null | undefined): string {
  if (metres == null) return "";
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;
}
