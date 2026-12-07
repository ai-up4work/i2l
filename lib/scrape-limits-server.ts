// lib/scrape-limits-server.ts
//
// SERVER-ONLY. Loads the saved scrape time limits (lib/scrape-limits.ts) and
// applies them to a lookup. Kept in this process for 15 s, so a lookup is a
// memory read almost every time; saving clears it at once.
//
// The ScraperAPI extractors read SCRAPERAPI_ATTEMPT_TIMEOUT_MS and
// SCRAPERAPI_TOTAL_BUDGET_MS from process.env on every call, so applying a
// saved limit means setting those two variables for this process. The
// original (Vercel/.env) values are remembered and put back if the saved
// value is later cleared.

import 'server-only'
import { EMPTY_SCRAPE_LIMITS, normalizeScrapeLimits, type ScrapeLimits } from '@/lib/scrape-limits'
import { readSetting } from '@/lib/site-settings-server'

export const SCRAPE_LIMITS_KEY = 'scrape-limits'
const CACHE_MS = 15_000

let cached: { at: number; limits: ScrapeLimits } | null = null
const original: Record<string, string | undefined> = {}
let remembered = false

export function clearScrapeLimitsCache() {
  cached = null
}

export async function loadScrapeLimits(): Promise<ScrapeLimits> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.limits
  const row = await readSetting(SCRAPE_LIMITS_KEY)
  const limits = row ? normalizeScrapeLimits(row.value) : { ...EMPTY_SCRAPE_LIMITS }
  cached = { at: Date.now(), limits }
  return limits
}

function setOrRestore(name: string, value: number | null) {
  if (!remembered) return
  if (value != null) process.env[name] = String(value)
  else if (original[name] === undefined) delete process.env[name]
  else process.env[name] = original[name]
}

/** Loads the saved limits and puts them into effect. Returns them. */
export async function applyScrapeLimits(): Promise<ScrapeLimits> {
  const limits = await loadScrapeLimits()
  if (!remembered) {
    original.SCRAPERAPI_ATTEMPT_TIMEOUT_MS = process.env.SCRAPERAPI_ATTEMPT_TIMEOUT_MS
    original.SCRAPERAPI_TOTAL_BUDGET_MS = process.env.SCRAPERAPI_TOTAL_BUDGET_MS
    remembered = true
  }
  setOrRestore('SCRAPERAPI_ATTEMPT_TIMEOUT_MS', limits.attemptMs)
  setOrRestore('SCRAPERAPI_TOTAL_BUDGET_MS', limits.totalMs)
  return limits
}

/** How many ScraperAPI keys are set (never their values). */
export function countScraperApiKeys(): number {
  const names = ['SCRAPERAPI_KEY', ...Array.from({ length: 10 }, (_, i) => `SCRAPERAPI_KEY_${i + 1}`)]
  return new Set(names.map((n) => (process.env[n] ?? '').trim()).filter(Boolean)).size
}
