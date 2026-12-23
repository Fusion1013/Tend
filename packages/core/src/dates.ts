/** Local calendar days. `setDate` arithmetic keeps them right across daylight saving changes. */
export const startOfDay = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
export function addDays(t: number, n: number): number {
  const d = new Date(t);
  return d.setDate(d.getDate() + n);
}
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function parseDay(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!).getTime();
}
/** Whole days from b to a. */
export const dayDiff = (a: number, b: number): number => Math.round((startOfDay(a) - startOfDay(b)) / 86_400_000);
/** `from`, then every n weeks for a year. */
export function everyWeeks(from: string, weeks: number): string[] {
  const start = parseDay(from);
  const end = new Date(start).setFullYear(new Date(start).getFullYear() + 1);
  const days: string[] = [];
  for (let t = start; t < end; t = addDays(t, 7 * weeks)) days.push(dayKey(t));
  return days;
}
