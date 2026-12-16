// Publish only the editorial note, never internal review fields or a replacement timestamp.
export function publicCorrection(edition: string, value?: { date: string; note: string }) {
  if (!value || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)
      || value.date < edition || typeof value.note !== "string" || !value.note.trim()) return {};
  const ms = Date.parse(value.date);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value.date) return {};
  return { correction: { date: value.date, note: value.note.trim() } };
}
