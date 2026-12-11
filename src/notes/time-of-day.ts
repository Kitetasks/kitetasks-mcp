/** A wall-clock time with no date and no zone, stored in the notes block as `Time: HH:mm`. */
export interface TimeOfDay {
  hour: number;
  minute: number;
}

/** Two colon-separated runs of ASCII digits, hour 0–23 and minute 0–59. Padding is optional. */
export function parseTimeOfDay(text: string): TimeOfDay | null {
  const parts = text.split(':');
  if (parts.length !== 2) return null;
  const [hourText, minuteText] = parts as [string, string];
  if (!/^[0-9]+$/.test(hourText) || !/^[0-9]+$/.test(minuteText)) return null;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function formatTimeOfDay(time: TimeOfDay): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}
