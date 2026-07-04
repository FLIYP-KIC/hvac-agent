import pg from "pg";

/**
 * Minimal query surface every helper is written against. Production passes a
 * pg Pool; tests pass a stub. Helpers never construct their own connection —
 * dependency injection keeps the ops DB the only DB this code can ever touch.
 */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

let pool: pg.Pool | undefined;

/** Lazy singleton pool against the OPERATIONS database (Neon project 2). */
export function opsPool(): pg.Pool {
  if (!pool) {
    const url = process.env.NEON_DATABASE_URL_OPS;
    if (!url) {
      throw new Error(
        "NEON_DATABASE_URL_OPS is not set — the operations DB is unconfigured. " +
          "See MANUAL_SETUP.md A10. (Never point this at the lead-scraper DB.)",
      );
    }
    pool = new pg.Pool({ connectionString: url, max: 5 });
  }
  return pool;
}
