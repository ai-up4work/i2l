// lib/scrape-limits.ts
//
// Shared (browser + server) shape of the editable scrape time limits.
// Every field is optional: empty means "use the environment variable, else
// the built-in default" — so nothing changes until someone saves a value.
//
//   attemptMs  one ScraperAPI call (SCRAPERAPI_ATTEMPT_TIMEOUT_MS)
//   totalMs    all ScraperAPI tries for one link (SCRAPERAPI_TOTAL_BUDGET_MS)
//   deadlineMs the whole "our own scraper" phase of a lookup
//              (PRODUCT_LOOKUP_DEADLINE_MS); the backup scraper runs after it

export type ScrapeLimits = {
  attemptMs: number | null
  totalMs: number | null
  deadlineMs: number | null
}

export const SCRAPE_LIMIT_RANGES = {
  attemptMs: { min: 5_000, max: 90_000, builtIn: 45_000 },
  totalMs: { min: 10_000, max: 120_000, builtIn: 300_000 },
  deadlineMs: { min: 20_000, max: 100_000, builtIn: 60_000 },
} as const

export const EMPTY_SCRAPE_LIMITS: ScrapeLimits = { attemptMs: null, totalMs: null, deadlineMs: null }

function one(raw: unknown, key: keyof typeof SCRAPE_LIMIT_RANGES): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  const { min, max } = SCRAPE_LIMIT_RANGES[key]
  return Math.round(Math.min(max, Math.max(min, n)))
}

export function normalizeScrapeLimits(raw: unknown): ScrapeLimits {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    attemptMs: one(r.attemptMs, 'attemptMs'),
    totalMs: one(r.totalMs, 'totalMs'),
    deadlineMs: one(r.deadlineMs, 'deadlineMs'),
  }
}
