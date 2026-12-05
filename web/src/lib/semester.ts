/**
 * Semesters are stored as "<Odd|Even> <academic year>", e.g. "Odd 2026-27".
 * At JAIN the Odd semester of AY 2026-27 runs July–December 2026 and the
 * Even semester January–June 2027, so the academic year follows from the semester.
 */

export type Term = "Odd" | "Even";

export function parseSemester(value: string | undefined | null): { term: Term; year: string } | null {
  const match = /^(Odd|Even)\s+(\d{4})-(\d{2})$/.exec(String(value ?? "").trim());
  return match ? { term: match[1] as Term, year: `${match[2]}-${match[3]}` } : null;
}

/** "Odd 2026-27" -> "2026-27" (empty if the value is not a known semester). */
export function acYearOf(value: string | undefined | null): string {
  return parseSemester(value)?.year ?? "";
}

/** "Odd 2026-27" -> "July–December 2026"; "Even 2026-27" -> "January–June 2027". */
export function semesterRange(value: string | undefined | null): string {
  const parsed = parseSemester(value);
  if (!parsed) return "";
  const start = Number(parsed.year.slice(0, 4));
  return parsed.term === "Odd" ? `July–December ${start}` : `January–June ${start + 1}`;
}

/** "Odd 2026-27" -> "Odd semester, AY 2026–27 (July–December 2026)". Unknown values come back unchanged. */
export function semesterLabel(value: string | undefined | null): string {
  const parsed = parseSemester(value);
  if (!parsed) return String(value ?? "");
  return `${parsed.term} semester, AY ${parsed.year.replace("-", "–")} (${semesterRange(value)})`;
}

/** The academic year running on a date: July starts a new one. */
export function currentAcademicYear(now = new Date()): string {
  const year = now.getFullYear();
  const start = now.getMonth() >= 6 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function previousYear(acYear: string): string {
  const start = Number(acYear.slice(0, 4)) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/**
 * The semesters a form offers, newest first: only the current academic year and
 * the one before it (closure reports look back), out of the years the office has
 * switched on. If none of those are switched on, every enabled year is offered.
 */
export function semesterChoices(enabledYears: string[], enabledTerms: string[], now = new Date(), keep = ""): string[] {
  const current = currentAcademicYear(now);
  const relevant = enabledYears.filter((y) => y === current || y === previousYear(current));
  const years = [...(relevant.length ? relevant : enabledYears)].sort().reverse();
  const terms = (["Even", "Odd"] as const).filter((t) => enabledTerms.includes(t));
  const options = years.flatMap((y) => terms.map((t) => `${t} ${y}`));
  // A value saved earlier stays selectable even if its year is no longer offered.
  if (keep && !options.includes(keep)) options.unshift(keep);
  return options;
}

/** The semester running today: July–December is Odd, January–June is Even. */
export function currentSemester(now = new Date()): string {
  return `${now.getMonth() >= 6 ? "Odd" : "Even"} ${currentAcademicYear(now)}`;
}
