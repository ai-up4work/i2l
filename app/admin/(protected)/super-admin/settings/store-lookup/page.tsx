// app/admin/(protected)/super-admin/settings/store-lookup/page.tsx
//
// Super Admin only (middleware gates /admin/super-admin/**; the API re-checks).
// Two things that shape product-link lookups:
//   1. Time limits for the ScraperAPI step and the lookup as a whole.
//   2. The "stores you can shop from" list shoppers see on /shop-from-india,
//      /stores and the Shop menu: links to big and small stores NOT affiliated
//      with Wishdrop. Each store, each logo, or every logo at once can be
//      hidden here without a deploy. A live preview shows what shoppers see.
'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, ExternalLink, EyeOff, ImageOff, Plus, Store, Timer, Trash2 } from 'lucide-react'
import {
  btnPrimary,
  btnSecondary,
  btnSmall,
  FieldLabel,
  FullPageLoading,
  IconTile,
  input,
  Notice,
  PageHeader,
  PageShell,
  StatusPill,
} from '@/components/admin/catalogue/ui'
import LinkStoreLogo from '@/components/public/LinkStoreLogo'
import type { LinkStore, LinkStoresConfig } from '@/lib/link-stores'

type Limits = { attemptMs: number | null; totalMs: number | null; deadlineMs: number | null }
type Range = { min: number; max: number; builtIn: number }
type View = {
  limits: Limits
  limitsSaved: boolean
  limitsUpdatedAt: string | null
  limitsUpdatedBy: string | null
  limitRanges: { attemptMs: Range; totalMs: Range; deadlineMs: Range }
  envLimits: Limits
  scraperApiKeys: number
  stores: LinkStoresConfig
  storesSaved: boolean
  storesUpdatedAt: string | null
  storesUpdatedBy: string | null
  defaultStores: LinkStoresConfig
}

type Msg = { ok: boolean; text: string } | null

const secs = (ms: number | null) => (ms == null ? '' : String(Math.round(ms / 1000)))
const toMs = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 1000))

function when(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function host(url: string) {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// ── small pieces ───────────────────────────────────────────────────────────

function Switch({ on, onChange, label, hint, compact }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string; compact?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`group flex items-center gap-3 text-left outline-none ${compact ? '' : 'w-full'}`}
    >
      <span
        className={`relative inline-flex h-6 w-10 flex-none items-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-teal/40 ${
          on ? 'bg-teal-deep' : 'bg-ink/20'
        }`}
      >
        <span className={`absolute h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${on ? 'left-[20px]' : 'left-[3px]'}`} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {hint && <span className="block text-xs leading-snug text-ink/50">{hint}</span>}
      </span>
    </button>
  )
}

function Panel({
  icon,
  title,
  description,
  badge,
  children,
}: {
  icon: React.ReactNode
  title: string
  description: React.ReactNode
  badge?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-3xl border border-ink/10 bg-card shadow-[0_1px_0_rgba(8,39,79,0.03),0_24px_48px_-36px_rgba(8,39,79,0.3)]">
      <header className="flex flex-wrap items-start gap-4 border-b border-ink/[0.07] bg-gradient-to-b from-parchment/70 to-transparent px-6 py-5">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-indigo/[0.08] text-indigo">{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink/55">{description}</p>
        </div>
        {badge}
      </header>
      <div className="px-6 py-6">{children}</div>
    </section>
  )
}

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null
  return <span className={`text-sm font-medium ${msg.ok ? 'text-teal-deep' : 'text-red-700'}`}>{msg.text}</span>
}

function LimitTile({
  step,
  label,
  hint,
  value,
  onChange,
  range,
  env,
}: {
  step: number
  label: string
  hint: string
  value: string
  onChange: (v: string) => void
  range: Range
  env: number | null
}) {
  const effective = env ?? range.builtIn
  return (
    <div className="flex flex-col rounded-2xl border border-ink/10 bg-parchment/40 p-4">
      <div className="flex items-center gap-2">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-indigo text-[11px] font-bold text-parchment">{step}</span>
        <span className="text-sm font-semibold text-ink">{label}</span>
      </div>
      <p className="mt-1 min-h-[2.5rem] text-xs leading-relaxed text-ink/50">{hint}</p>
      <div className="relative mt-3">
        <input
          className={`${input} pr-10 font-display text-2xl`}
          type="number"
          inputMode="numeric"
          min={Math.round(range.min / 1000)}
          max={Math.round(range.max / 1000)}
          placeholder={String(Math.round(effective / 1000))}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-ink/40">s</span>
      </div>
      <p className="mt-2 text-[11px] text-ink/45">
        {Math.round(range.min / 1000)}–{Math.round(range.max / 1000)} s · empty = {env ? `Vercel value (${Math.round(env / 1000)} s)` : `built-in (${Math.round(range.builtIn / 1000)} s)`}
      </p>
    </div>
  )
}

// ── page ───────────────────────────────────────────────────────────────────

export default function StoreLookupPage() {
  const [view, setView] = useState<View | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [attempt, setAttempt] = useState('')
  const [total, setTotal] = useState('')
  const [deadline, setDeadline] = useState('')
  const [cfg, setCfg] = useState<LinkStoresConfig | null>(null)
  const [open, setOpen] = useState<Set<number>>(new Set())

  const [busy, setBusy] = useState<string | null>(null)
  const [limitsMsg, setLimitsMsg] = useState<Msg>(null)
  const [storesMsg, setStoresMsg] = useState<Msg>(null)

  const apply = useCallback((v: View, which: 'limits' | 'stores' | 'both' = 'both') => {
    setView(v)
    if (which !== 'stores') {
      setAttempt(secs(v.limits.attemptMs))
      setTotal(secs(v.limits.totalMs))
      setDeadline(secs(v.limits.deadlineMs))
    }
    if (which !== 'limits') {
      setCfg(v.stores)
      setOpen(new Set())
    }
  }, [])

  useEffect(() => {
    let alive = true
    fetch('/api/admin/store-lookup', { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (!alive) return
        if (!r.ok) setLoadError((j as { error?: string }).error ?? 'Could not load the settings.')
        else apply(j as View)
      })
      .catch(() => alive && setLoadError('Could not load the settings.'))
    return () => {
      alive = false
    }
  }, [apply])

  const dirtyStores = useMemo(() => !!view && !!cfg && JSON.stringify(cfg) !== JSON.stringify(view.stores), [view, cfg])
  const dirtyLimits = useMemo(
    () => !!view && (toMs(attempt) !== view.limits.attemptMs || toMs(total) !== view.limits.totalMs || toMs(deadline) !== view.limits.deadlineMs),
    [view, attempt, total, deadline],
  )

  if (loadError) {
    return (
      <PageShell narrow>
        <Notice tone="red">{loadError}</Notice>
      </PageShell>
    )
  }
  if (!view || !cfg) return <FullPageLoading label="Loading store lookup…" />

  const ranges = view.limitRanges

  async function call(method: 'PUT' | 'DELETE', section: 'limits' | 'stores', value?: unknown) {
    const res = await fetch(method === 'PUT' ? '/api/admin/store-lookup' : `/api/admin/store-lookup?section=${section}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'PUT' ? JSON.stringify({ section, value }) : undefined,
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error((j as { error?: string }).error ?? 'Could not save. Please try again.')
    return j as View
  }

  async function run(kind: 'limits' | 'stores', fn: () => Promise<View>, okText: string) {
    const setMsg = kind === 'limits' ? setLimitsMsg : setStoresMsg
    setBusy(kind)
    setMsg(null)
    try {
      apply(await fn(), kind)
      setMsg({ ok: true, text: okText })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save.' })
    } finally {
      setBusy(null)
    }
  }

  const saveLimits = () =>
    run('limits', () => call('PUT', 'limits', { attemptMs: toMs(attempt), totalMs: toMs(total), deadlineMs: toMs(deadline) }), 'Saved. New lookups use this within about 15 seconds.')
  const resetLimits = () => {
    if (!window.confirm('Remove the saved time limits? Lookups go back to the Vercel values or the built-in defaults.')) return
    void run('limits', () => call('DELETE', 'limits'), 'Saved limits removed.')
  }
  const saveStores = () => run('stores', () => call('PUT', 'stores', cfg), 'Saved. The site shows this now.')
  const resetStores = () => {
    if (!window.confirm('Remove your saved list and go back to the built-in stores?')) return
    void run('stores', () => call('DELETE', 'stores'), 'Back to the built-in list.')
  }

  const preset = (a: number, t: number, d: number) => {
    setAttempt(String(a))
    setTotal(String(t))
    setDeadline(String(d))
  }

  const patchCfg = (p: Partial<LinkStoresConfig>) => setCfg({ ...cfg, ...p })
  const patchStore = (i: number, p: Partial<LinkStore>) => setCfg({ ...cfg, stores: cfg.stores.map((s, k) => (k === i ? { ...s, ...p } : s)) })
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= cfg.stores.length) return
    const next = [...cfg.stores]
    ;[next[i], next[j]] = [next[j], next[i]]
    setCfg({ ...cfg, stores: next })
    setOpen(new Set())
  }
  const remove = (i: number) => {
    if (!window.confirm(`Remove ${cfg.stores[i].name || 'this store'} from the list?`)) return
    setCfg({ ...cfg, stores: cfg.stores.filter((_, k) => k !== i) })
    setOpen(new Set())
  }
  const add = () => {
    setCfg({
      ...cfg,
      stores: [...cfg.stores, { id: `store-${cfg.stores.length + 1}`, name: '', url: '', logoUrl: '', showLogo: true, enabled: true, blurb: '', guideSlug: '' }],
    })
    setOpen(new Set([cfg.stores.length]))
  }
  const toggleOpen = (i: number) =>
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })

  const shown = cfg.stores.filter((s) => s.enabled)
  const logoOf = (s: LinkStore) => (cfg.showLogos && s.showLogo ? s.logoUrl : '')

  return (
    <PageShell>
      <div className="mx-auto max-w-[1320px]">
      <PageHeader
        leading={
          <IconTile>
            <Store size={22} />
          </IconTile>
        }
        title="Store lookup"
        meta="How long a product-link lookup may take, and which stores shoppers are pointed to for browsing."
      />

      <div className="mt-8 grid items-start gap-7 pb-24 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-7">
        {/* ── time limits ─────────────────────────────────────────────── */}
        <Panel
          icon={<Timer size={20} />}
          title="Time limits"
          description="Stores like Meesho block normal requests, so Wishdrop fetches them through ScraperAPI, which can take 30–60 seconds. If these are too short, the lookup gives up and asks the shopper for a screenshot."
          badge={
            <StatusPill tone={view.scraperApiKeys > 0 ? 'live' : 'draft'}>
              {view.scraperApiKeys > 0 ? `${view.scraperApiKeys} ScraperAPI key${view.scraperApiKeys === 1 ? '' : 's'}` : 'No ScraperAPI key'}
            </StatusPill>
          }
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <LimitTile step={1} label="One try" hint="How long a single ScraperAPI call may hang." value={attempt} onChange={setAttempt} range={ranges.attemptMs} env={view.envLimits.attemptMs} />
            <LimitTile step={2} label="All tries" hint="Every key and retry for one link, together." value={total} onChange={setTotal} range={ranges.totalMs} env={view.envLimits.totalMs} />
            <LimitTile step={3} label="Whole first phase" hint="Then the backup scraper gets its turn. Keep it above step 2." value={deadline} onChange={setDeadline} range={ranges.deadlineMs} env={view.envLimits.deadlineMs} />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-ink/50">
            <span>Quick start:</span>
            <button type="button" className={btnSmall} onClick={() => preset(45, 60, 90)}>
              Meesho-friendly · 45 / 60 / 90
            </button>
            <button type="button" className={btnSmall} onClick={() => preset(20, 30, 45)}>
              Faster · 20 / 30 / 45
            </button>
          </div>

          {view.scraperApiKeys === 0 && (
            <div className="mt-4">
              <Notice>No ScraperAPI key is set on the server, so Meesho and Amazon lookups can’t use it. Add SCRAPERAPI_KEY in Vercel and redeploy.</Notice>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" className={btnPrimary} onClick={saveLimits} disabled={busy === 'limits' || !dirtyLimits}>
              {busy === 'limits' ? 'Saving…' : 'Save time limits'}
            </button>
            {view.limitsSaved && (
              <button type="button" className={btnSecondary} onClick={resetLimits} disabled={busy === 'limits'}>
                Remove saved limits
              </button>
            )}
            <Status msg={limitsMsg} />
            {view.limitsSaved && view.limitsUpdatedAt && (
              <span className="ml-auto text-xs text-ink/40">
                Saved {when(view.limitsUpdatedAt)}
                {view.limitsUpdatedBy ? ` · ${view.limitsUpdatedBy}` : ''}
              </span>
            )}
          </div>
        </Panel>

        {/* ── stores ──────────────────────────────────────────────────── */}
        <Panel
          icon={<Store size={20} />}
          title="Stores shoppers can browse"
          description="Shown on Shop from India, the Stores page and the Shop menu. These stores are not affiliated with Wishdrop: shoppers open the store, copy a product link and bring it back for a price."
          badge={
            <a href="/shop-from-india#stores" target="_blank" rel="noreferrer" className={btnSmall}>
              View on site <ExternalLink size={12} />
            </a>
          }
        >
          {/* master switches */}
          <div className="grid gap-4 rounded-2xl border border-ink/10 bg-parchment/40 p-4 sm:grid-cols-2">
            <Switch on={cfg.enabled} onChange={(v) => patchCfg({ enabled: v })} label="Show on the site" hint="Off removes the list from every page and menu." />
            <Switch on={cfg.showLogos} onChange={(v) => patchCfg({ showLogos: v })} label="Show store logos" hint="Off hides every logo at once, e.g. after a copyright notice." />
          </div>

          {/* wording */}
          <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_2fr]">
            <FieldLabel label="Small label above the title">
              <input className={input} value={cfg.eyebrow} maxLength={60} onChange={(e) => patchCfg({ eyebrow: e.target.value })} />
            </FieldLabel>
            <FieldLabel label="Title">
              <input className={input} value={cfg.title} maxLength={120} onChange={(e) => patchCfg({ title: e.target.value })} />
            </FieldLabel>
          </div>
          <div className="mt-4 grid gap-4">
            <FieldLabel label="Intro text">
              <textarea className={input} rows={2} value={cfg.intro} maxLength={400} onChange={(e) => patchCfg({ intro: e.target.value })} />
            </FieldLabel>
            <FieldLabel label="Disclaimer under the list" hint="Say you are not affiliated. Leave empty to hide it.">
              <textarea className={input} rows={2} value={cfg.disclaimer} maxLength={400} onChange={(e) => patchCfg({ disclaimer: e.target.value })} />
            </FieldLabel>
          </div>

          {/* store list */}
          <div className="mb-3 mt-8 flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-ink">
              Stores <span className="ml-1 text-sm font-normal text-ink/45">{shown.length} of {cfg.stores.length} shown</span>
            </h3>
            <button type="button" className={btnSmall} onClick={add}>
              <Plus size={13} /> Add store
            </button>
          </div>

          <ul className="space-y-2.5">
            {cfg.stores.map((s, i) => {
              const isOpen = open.has(i)
              const h = host(s.url)
              return (
                <li key={i} className={`rounded-2xl border bg-white transition-colors ${s.enabled ? 'border-ink/10' : 'border-ink/[0.07] bg-parchment/50'}`}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
                    <div className={`flex min-w-0 flex-1 items-center gap-3 ${s.enabled ? '' : 'opacity-55'}`}>
                      <LinkStoreLogo name={s.name || '?'} logo={logoOf(s)} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{s.name || 'New store'}</p>
                        <p className="truncate text-xs text-ink/45">{h || 'No website yet'}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                      <Switch compact on={s.enabled} onChange={(v) => patchStore(i, { enabled: v })} label="Listed" />
                      <Switch compact on={s.showLogo} onChange={(v) => patchStore(i, { showLogo: v })} label="Logo" />
                    </div>

                    <div className="flex items-center gap-1">
                      <button type="button" className={btnSmall} onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" className={btnSmall} onClick={() => move(i, 1)} disabled={i === cfg.stores.length - 1} aria-label="Move down">
                        <ArrowDown size={13} />
                      </button>
                      <button type="button" className={btnSmall} onClick={() => toggleOpen(i)} aria-expanded={isOpen}>
                        Edit <ChevronDown size={13} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {(!s.enabled || (cfg.showLogos && s.enabled && !s.showLogo)) && (
                    <div className="flex gap-3 border-t border-ink/[0.06] px-4 py-1.5 text-[11px] text-ink/50">
                      {!s.enabled && (
                        <span className="inline-flex items-center gap-1">
                          <EyeOff size={11} /> Hidden from shoppers
                        </span>
                      )}
                      {s.enabled && cfg.showLogos && !s.showLogo && (
                        <span className="inline-flex items-center gap-1">
                          <ImageOff size={11} /> Listed without its logo
                        </span>
                      )}
                    </div>
                  )}

                  {isOpen && (
                    <div className="border-t border-ink/[0.07] bg-parchment/30 px-4 py-4">
                      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                        <FieldLabel label="Name">
                          <input className={input} value={s.name} maxLength={60} onChange={(e) => patchStore(i, { name: e.target.value })} />
                        </FieldLabel>
                        <FieldLabel label="Store website">
                          <input className={input} placeholder="https://www.example.com" value={s.url} onChange={(e) => patchStore(i, { url: e.target.value })} />
                        </FieldLabel>
                        <FieldLabel label="One short line">
                          <input className={input} value={s.blurb} maxLength={140} onChange={(e) => patchStore(i, { blurb: e.target.value })} />
                        </FieldLabel>
                        <FieldLabel label="Logo (path or https link)" hint="Empty shows a plain letter instead.">
                          <input className={input} placeholder="/logos/store.png" value={s.logoUrl} onChange={(e) => patchStore(i, { logoUrl: e.target.value })} />
                        </FieldLabel>
                        <FieldLabel label="Guide page (optional)" hint="e.g. meesho → /shop-from-india/meesho. Ignored if no such guide exists.">
                          <input className={input} value={s.guideSlug} onChange={(e) => patchStore(i, { guideSlug: e.target.value })} />
                        </FieldLabel>
                      </div>
                      <div className="mt-3 flex justify-end">
                        <button type="button" className={`${btnSmall} !border-red-200 !text-red-700 hover:!bg-red-50`} onClick={() => remove(i)}>
                          <Trash2 size={13} /> Remove store
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
            {cfg.stores.length === 0 && <li className="rounded-2xl border border-dashed border-ink/15 p-6 text-center text-sm text-ink/50">No stores yet. Add one, or the list stays hidden.</li>}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {view.storesSaved && (
              <button type="button" className={btnSecondary} onClick={resetStores} disabled={busy === 'stores'}>
                Back to built-in list
              </button>
            )}
            <Status msg={storesMsg} />
            {view.storesSaved && view.storesUpdatedAt && (
              <span className="ml-auto text-xs text-ink/40">
                Saved {when(view.storesUpdatedAt)}
                {view.storesUpdatedBy ? ` · ${view.storesUpdatedBy}` : ''}
              </span>
            )}
          </div>
        </Panel>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <div className="overflow-hidden rounded-3xl border border-ink/10 bg-card shadow-[0_1px_0_rgba(8,39,79,0.03),0_24px_48px_-36px_rgba(8,39,79,0.3)]">
            <div className="flex items-center justify-between border-b border-ink/[0.07] bg-gradient-to-b from-parchment/70 to-transparent px-5 py-4">
              <h3 className="font-display text-base font-semibold text-ink">What shoppers see</h3>
              <span className="text-[11px] text-ink/40">Live preview</span>
            </div>
            <div className="p-5">
              <div className="rounded-2xl border border-dashed border-ink/15 bg-parchment/50 p-4">
                {!cfg.enabled || shown.length === 0 ? (
                  <p className="py-8 text-center text-sm text-ink/45">{!cfg.enabled ? 'The section is switched off, so nothing shows.' : 'No stores are listed, so nothing shows.'}</p>
                ) : (
                  <>
                    {cfg.eyebrow && <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-teal-deep">{cfg.eyebrow}</p>}
                    <p className="mt-1 font-display text-lg font-semibold text-indigo">{cfg.title}</p>
                    {cfg.intro && <p className="mt-1.5 text-[12px] leading-relaxed text-ink/60">{cfg.intro}</p>}
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
                      {shown.map((s, i) => (
                        <div key={i} className="rounded-2xl bg-card p-3 ring-1 ring-ink/[0.08]">
                          <div className="flex items-center gap-2.5">
                            <LinkStoreLogo name={s.name || '?'} logo={logoOf(s)} />
                            <span className="min-w-0 flex-1 truncate font-display text-sm font-semibold text-indigo">{s.name || 'New store'}</span>
                            <ArrowUpRight size={14} className="flex-none text-teal-deep" />
                          </div>
                          {s.blurb && <p className="mt-2 text-xs leading-relaxed text-ink/55">{s.blurb}</p>}
                        </div>
                      ))}
                    </div>
                    {cfg.disclaimer && <p className="mt-3 text-[10.5px] leading-relaxed text-ink/45">{cfg.disclaimer}</p>}
                  </>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>
      </div>

      {/* sticky save bar — appears only when the stores list has unsaved changes */}
      {dirtyStores && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-ink/10 bg-indigo py-2 pl-5 pr-2 text-parchment shadow-[0_18px_40px_-14px_rgba(8,39,79,0.6)]">
            <span className="text-sm">You have unsaved changes to the stores list</span>
            <button
              type="button"
              className="rounded-full px-3 py-1.5 text-sm text-parchment/70 transition-colors hover:text-parchment"
              onClick={() => {
                setCfg(view.stores)
                setOpen(new Set())
              }}
            >
              Discard
            </button>
            <button type="button" className="rounded-full bg-parchment px-4 py-1.5 text-sm font-semibold text-indigo transition-colors hover:bg-white disabled:opacity-60" onClick={saveStores} disabled={busy === 'stores'}>
              {busy === 'stores' ? 'Saving…' : 'Save stores'}
            </button>
          </div>
        </div>
      )}
    </PageShell>
  )
}
