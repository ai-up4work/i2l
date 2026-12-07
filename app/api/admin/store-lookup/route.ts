// app/api/admin/store-lookup/route.ts
//
// Super Admin only. Two things edited on one page (Admin -> Super Admin ->
// Store lookup), both stored in public.site_settings:
//   - scrape time limits   (lib/scrape-limits.ts)
//   - the "stores you can shop from" list shown to shoppers (lib/link-stores.ts)
//
// GET            -> both, plus the built-in defaults and how many ScraperAPI keys are set.
// PUT { section: 'limits' | 'stores', value }  -> validate and save one of them.
// DELETE ?section=limits|stores                -> remove the saved copy (defaults apply again).

import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag, revalidatePath } from 'next/cache'
import { requireStaffRole, SUPER_ADMIN_ONLY } from '@/lib/supabase/admin-auth'
import { logAuditEvent } from '@/lib/audit-event'
import { normalizeScrapeLimits, SCRAPE_LIMIT_RANGES } from '@/lib/scrape-limits'
import { clearScrapeLimitsCache, countScraperApiKeys, loadScrapeLimits, SCRAPE_LIMITS_KEY } from '@/lib/scrape-limits-server'
import { DEFAULT_LINK_STORES, normalizeLinkStores } from '@/lib/link-stores'
import { LINK_STORES_KEY, LINK_STORES_TAG, loadLinkStoresRecord } from '@/lib/link-stores-server'
import { deleteSetting, readSetting, writeSetting } from '@/lib/site-settings-server'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

async function view() {
  const [limitsRow, stores] = await Promise.all([readSetting(SCRAPE_LIMITS_KEY), loadLinkStoresRecord()])
  // A direct read so the page never shows a stale 15 s copy.
  clearScrapeLimitsCache()
  const limits = limitsRow ? normalizeScrapeLimits(limitsRow.value) : await loadScrapeLimits()
  return {
    limits,
    limitsSaved: !!limitsRow,
    limitsUpdatedAt: limitsRow?.updatedAt ?? null,
    limitsUpdatedBy: limitsRow?.updatedBy ?? null,
    limitRanges: SCRAPE_LIMIT_RANGES,
    envLimits: {
      attemptMs: Number(process.env.SCRAPERAPI_ATTEMPT_TIMEOUT_MS) || null,
      totalMs: Number(process.env.SCRAPERAPI_TOTAL_BUDGET_MS) || null,
      deadlineMs: Number(process.env.PRODUCT_LOOKUP_DEADLINE_MS) || null,
    },
    scraperApiKeys: countScraperApiKeys(),
    stores: stores.config,
    storesSaved: stores.saved,
    storesUpdatedAt: stores.updatedAt,
    storesUpdatedBy: stores.updatedBy,
    defaultStores: DEFAULT_LINK_STORES,
  }
}

async function staffName(admin: { from: (t: string) => any }, staffId: string) {
  const { data } = await admin.from('staff_accounts').select('name').eq('id', staffId).maybeSingle()
  return (data as { name?: string | null } | null)?.name ?? 'Super Admin'
}

export async function GET() {
  const auth = await requireStaffRole(SUPER_ADMIN_ONLY)
  if (!auth.ok) return auth.response
  return NextResponse.json(await view(), { headers: NO_STORE })
}

export async function PUT(req: NextRequest) {
  const auth = await requireStaffRole(SUPER_ADMIN_ONLY)
  if (!auth.ok) return auth.response

  const body = (await req.json().catch(() => null)) as { section?: unknown; value?: unknown } | null
  if (!body || (body.section !== 'limits' && body.section !== 'stores')) {
    return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 })
  }
  const by = await staffName(auth.admin, auth.staffId)

  if (body.section === 'limits') {
    const limits = normalizeScrapeLimits(body.value)
    const saved = await writeSetting(SCRAPE_LIMITS_KEY, limits, by)
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.needsMigration ? 409 : 500 })
    clearScrapeLimitsCache()
    void logAuditEvent({
      entity: 'scrape_limits',
      label: 'Scrape time limits',
      summary: `${by} changed the scrape time limits`,
      severity: 'warning',
      detail: limits,
      route: '/admin/super-admin/settings/store-lookup',
    })
  } else {
    const config = normalizeLinkStores(body.value)
    const saved = await writeSetting(LINK_STORES_KEY, config, by)
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.needsMigration ? 409 : 500 })
    revalidateTag(LINK_STORES_TAG, { expire: 0 })
    revalidatePath('/shop-from-india')
    revalidatePath('/stores')
    void logAuditEvent({
      entity: 'link_stores',
      label: 'Stores you can shop from',
      summary: `${by} updated the stores list shown to shoppers`,
      severity: 'info',
      detail: {
        enabled: config.enabled,
        showLogos: config.showLogos,
        shown: config.stores.filter((s) => s.enabled).length,
        total: config.stores.length,
      },
      route: '/admin/super-admin/settings/store-lookup',
    })
  }
  return NextResponse.json(await view(), { headers: NO_STORE })
}

export async function DELETE(req: NextRequest) {
  const auth = await requireStaffRole(SUPER_ADMIN_ONLY)
  if (!auth.ok) return auth.response
  const section = new URL(req.url).searchParams.get('section')
  if (section !== 'limits' && section !== 'stores') return NextResponse.json({ error: 'Unknown section.' }, { status: 400 })
  const ok = await deleteSetting(section === 'limits' ? SCRAPE_LIMITS_KEY : LINK_STORES_KEY)
  if (!ok) return NextResponse.json({ error: 'Could not remove the saved settings.' }, { status: 500 })
  if (section === 'limits') clearScrapeLimitsCache()
  else {
    revalidateTag(LINK_STORES_TAG, { expire: 0 })
    revalidatePath('/shop-from-india')
    revalidatePath('/stores')
  }
  return NextResponse.json(await view(), { headers: NO_STORE })
}
