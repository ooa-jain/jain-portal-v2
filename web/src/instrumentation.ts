/** Runs once when the server starts: database indexes, and the department logins. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { ensureIndexes } = await import("./lib/indexes");
  // Do not hold up start-up; queries work (more slowly) until indexes are ready.
  ensureIndexes().catch((error) => console.error("[indexes]", error));
  // Department logins from the Office's sheet, created if missing (a file on the server, never in git: see lib/department-seed-run.ts).
  const { ensureDepartmentLogins } = await import("./lib/department-seed-run");
  // Retry for a few minutes if the database is not reachable yet.
  const attempt = (n: number) =>
    ensureDepartmentLogins().catch((error) => {
      console.error(`[departments] attempt ${n} failed:`, (error as Error).message);
      if (n < 10) setTimeout(() => attempt(n + 1), 30_000);
    });
  attempt(1);
}
