// Wall-clock times in a named time zone ↔ UTC instants, with Intl only (no time zone library). Used by the newsletter
// schedule so "09:00 Europe/London" means 09:00 in London whatever the sender's device zone is.

const parts = (date: Date, zone: string) => {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return { year: +values.year, month: +values.month, day: +values.day, hour: +values.hour, minute: +values.minute, second: +values.second };
};

function offset(date: Date, zone: string) {
  const p = parts(date, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-10T09:00" in `zone` → ISO instant. Returns null for an invalid input. */
export function zonedToUtc(wall: string, zone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(wall);
  if (!match) return null;
  try {
    const guess = Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5]);
    const first = offset(new Date(guess), zone);
    let utc = guess - first;
    const second = offset(new Date(utc), zone);
    if (second !== first) utc = guess - second;
    return new Date(utc).toISOString();
  } catch {
    return null;
  }
}

/** ISO instant → "YYYY-MM-DDTHH:mm" as the clock reads in `zone`. */
export function utcToZoned(iso: string, zone: string): string {
  try {
    const p = parts(new Date(iso), zone);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
  } catch {
    return '';
  }
}

export function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

export const commonZones = [
  'UTC', 'Europe/London', 'Europe/Dublin', 'Europe/Paris', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Amsterdam', 'Europe/Stockholm',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Sao_Paulo',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland', 'Africa/Johannesburg',
];
