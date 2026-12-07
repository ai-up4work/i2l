// app/admin/(protected)/super-admin/settings/store-lookup/page.tsx
//
// Super Admin only (middleware gates /admin/super-admin/**; the API re-checks).
// Two things that shape product-link lookups:
//   1. Time limits for the ScraperAPI step and the lookup as a whole.
//   2. The "stores you can shop from" list shoppers see on /shop-from-india:
//      links to big and small stores NOT affiliated with Wishdrop. Each store,
//      each logo, or every logo at once can be hidden here without a deploy.
'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Eye, EyeOff, Plus, Store, Trash2 } from 'lucide-react'
import {
  btnPrimary,
  btnSecondary,
  btnSmall,
  card,
  FieldLabel,
  FullPageLoading,
  IconTile,
  input,
  Notice,
  PageHeader,
  PageShell,
  Section,
  StatusPill,
} from '@/components/admin/catalogue/ui'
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

const secs = (ms: number | null) => (ms == null ? '' : String(Math.round(ms / 1000)))
const toMs = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 1000))

function when(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink/80">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-teal-deep" />
      {label}
    </label>
  )
}

export default function StoreLookupPage() {
  const [view, setView] = useState<View | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [attempt, setAttempt] = useState('')
  const [total, setTotal] = useState('')
  const [deadline, setDeadline] = useState('')
  const [cfg, setCfg] = useState<LinkStoresConfig | null>(null)

  const [busy, setBusy] = useState<string | null>(null)
  const [limitsMsg, setLimitsMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [storesMsg, setStoresMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const apply = useCallback((v: View, which: 'limits' | 'stores' | 'both' = 'both') => {
    setView(v)
    if (which !== 'stores') {
      setAttempt(secs(v.limits.attemptMs))
      setTotal(secs(v.limits.totalMs))
      setDeadline(secs(v.limits.deadlineMs))
    }
    if (which !== 'limits') setCfg(v.stores)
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

  async function saveLimits() {
    setBusy('limits')
    setLimitsMsg(null)
    try {
      const v = await call('PUT', 'limits', { attemptMs: toMs(attempt), totalMs: toMs(total), deadlineMs: toMs(deadline) })
      apply(v, 'limits')
      setLimitsMsg({ ok: true, text: 'Saved. New lookups use these within about 15 seconds.' })
    } catch (e) {
      setLimitsMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save.' })
    } finally {
      setBusy(null)
    }
  }

  async function resetLimits() {
    if (!window.confirm('Remove the saved time limits? Lookups go back to the Vercel environment values or the built-in defaults.')) return
    setBusy('limits')
    setLimitsMsg(null)
    try {
      apply(await call('DELETE', 'limits'), 'limits')
      setLimitsMsg({ ok: true, text: 'Saved limits removed.' })
    } catch (e) {
      setLimitsMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not remove.' })
    } finally {
      setBusy(null)
    }
  }

  async function saveStores() {
    setBusy('stores')
    setStoresMsg(null)
    try {
      const v = await call('PUT', 'stores', cfg)
      apply(v, 'stores')
      setStoresMsg({ ok: true, text: 'Saved. The site shows this now.' })
    } catch (e) {
      setStoresMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save.' })
    } finally {
      setBusy(null)
    }
  }

  async function resetStores() {
    if (!window.confirm('Remove your saved list and go back to the built-in stores?')) return
    setBusy('stores')
    setStoresMsg(null)
    try {
      apply(await call('DELETE', 'stores'), 'stores')
      setStoresMsg({ ok: true, text: 'Back to the built-in list.' })
    } catch (e) {
      setStoresMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not remove.' })
    } finally {
      setBusy(null)
    }
  }

  const patchCfg = (p: Partial<LinkStoresConfig>) => setCfg({ ...cfg, ...p })
  const patchStore = (i: number, p: Partial<LinkStore>) =>
    setCfg({ ...cfg, stores: cfg.stores.map((s, k) => (k === i ? { ...s, ...p } : s)) })
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= cfg.stores.length) return
    const next = [...cfg.stores]
    ;[next[i], next[j]] = [next[j], next[i]]
    setCfg({ ...cfg, stores: next })
  }
  const remove = (i: number) => {
    if (!window.confirm(`Remove ${cfg.stores[i].name || 'this store'} from the list?`)) return
    setCfg({ ...cfg, stores: cfg.stores.filter((_, k) => k !== i) })
  }
  const add = () =>
    setCfg({
      ...cfg,
      stores: [
        ...cfg.stores,
        { id: `store-${cfg.stores.length + 1}`, name: '', url: '', logoUrl: '', showLogo: true, enabled: true, blurb: '', guideSlug: '' },
      ],
    })

  const shown = cfg.stores.filter((s) => s.enabled).length

  const limitField = (
    label: string,
    value: string,
    set: (v: string) => void,
    r: Range,
    env: number | null,
    hint: string,
  ) => (
    <FieldLabel
      label={label}
      hint={
        <>
          {hint} Allowed {Math.round(r.min / 1000)}–{Math.round(r.max / 1000)} s. Empty uses{' '}
          {env ? `the Vercel value (${Math.round(env / 1000)} s)` : `the built-in default (${Math.round(r.builtIn / 1000)} s)`}.
        </>
      }
    >
      <input
        className={input}
        type="number"
        inputMode="numeric"
        min={Math.round(r.min / 1000)}
        max={Math.round(r.max / 1000)}
        placeholder={String(Math.round((env ?? r.builtIn) / 1000))}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </FieldLabel>
  )

  return (
    <PageShell narrow>
      <PageHeader
        leading={
          <IconTile>
            <Store size={22} />
          </IconTile>
        }
        title="Store lookup"
        meta="How long a product-link lookup may take, and which stores shoppers are pointed to for browsing."
      />

      <div className="mt-8 space-y-6">
        {/* ── time limits ─────────────────────────────────────────────── */}
        <Section
          title="Time limits"
          description="Big stores such as Meesho block normal requests, so Wishdrop fetches them through ScraperAPI, which can take 30–60 seconds. Too-short limits make the lookup give up and ask for a screenshot."
          action={
            <StatusPill tone={view.scraperApiKeys > 0 ? 'live' : 'draft'}>
              {view.scraperApiKeys > 0 ? `${view.scraperApiKeys} ScraperAPI key${view.scraperApiKeys === 1 ? '' : 's'} set` : 'No ScraperAPI key set'}
            </StatusPill>
          }
        >
          <div className="grid gap-4 sm:grid-cols-3">
            {limitField('One ScraperAPI try (seconds)', attempt, setAttempt, ranges.attemptMs, view.envLimits.attemptMs, 'How long a single call may hang.')}
            {limitField('All tries for one link (seconds)', total, setTotal, ranges.totalMs, view.envLimits.totalMs, 'Every key and retry together.')}
            {limitField('Whole first phase (seconds)', deadline, setDeadline, ranges.deadlineMs, view.envLimits.deadlineMs, 'Then the backup scraper gets its turn.')}
          </div>
          <p className="mt-3 text-xs text-ink/50">
            Tip: the third number should be a little more than the second, or the lookup stops before ScraperAPI is done. A good start for Meesho is 45 / 60 / 90.
            {view.limitsSaved && view.limitsUpdatedAt && ` Last saved ${when(view.limitsUpdatedAt)}${view.limitsUpdatedBy ? ` by ${view.limitsUpdatedBy}` : ''}.`}
          </p>
          {view.scraperApiKeys === 0 && (
            <div className="mt-3">
              <Notice>No ScraperAPI key is set on the server, so Meesho and Amazon lookups can’t use it. Add SCRAPERAPI_KEY in Vercel and redeploy.</Notice>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" className={btnPrimary} onClick={saveLimits} disabled={busy === 'limits'}>
              {busy === 'limits' ? 'Saving…' : 'Save time limits'}
            </button>
            {view.limitsSaved && (
              <button type="button" className={btnSecondary} onClick={resetLimits} disabled={busy === 'limits'}>
                Remove saved limits
              </button>
            )}
            {limitsMsg && <span className={`text-sm ${limitsMsg.ok ? 'text-teal-deep' : 'text-red-700'}`}>{limitsMsg.text}</span>}
          </div>
        </Section>

        {/* ── stores ──────────────────────────────────────────────────── */}
        <Section
          title="Stores shoppers can browse"
          description="Shown on the Shop from India page. These stores are not affiliated with Wishdrop: shoppers open the store, copy a product link and bring it back for a price."
          action={
            <a href="/shop-from-india#stores" target="_blank" rel="noreferrer" className={btnSmall}>
              View on site <ExternalLink size={12} />
            </a>
          }
        >
          <div className="space-y-4">
            <div className={`${card} space-y-3 p-4`}>
              <Toggle on={cfg.enabled} onChange={(v) => patchCfg({ enabled: v })} label="Show this section on the site" />
              <Toggle
                on={cfg.showLogos}
                onChange={(v) => patchCfg({ showLogos: v })}
                label="Show store logos (turn off to hide every logo at once, e.g. after a copyright notice)"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FieldLabel label="Small label above the title">
                <input className={input} value={cfg.eyebrow} maxLength={60} onChange={(e) => patchCfg({ eyebrow: e.target.value })} />
              </FieldLabel>
              <FieldLabel label="Title">
                <input className={input} value={cfg.title} maxLength={120} onChange={(e) => patchCfg({ title: e.target.value })} />
              </FieldLabel>
            </div>
            <FieldLabel label="Intro text">
              <textarea className={input} rows={2} value={cfg.intro} maxLength={400} onChange={(e) => patchCfg({ intro: e.target.value })} />
            </FieldLabel>
            <FieldLabel label="Disclaimer under the list" hint="Say you are not affiliated. Leave empty to hide it.">
              <textarea className={input} rows={2} value={cfg.disclaimer} maxLength={400} onChange={(e) => patchCfg({ disclaimer: e.target.value })} />
            </FieldLabel>

            <div className="flex items-center justify-between pt-2">
              <p className="text-sm font-semibold text-ink">
                Stores <span className="font-normal text-ink/50">({shown} of {cfg.stores.length} shown)</span>
              </p>
              <button type="button" className={btnSmall} onClick={add}>
                <Plus size={13} /> Add store
              </button>
            </div>

            <ul className="space-y-3">
              {cfg.stores.map((s, i) => (
                <li key={i} className={`${card} p-4 ${s.enabled ? '' : 'opacity-60'}`}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldLabel label="Name">
                      <input className={input} value={s.name} maxLength={60} onChange={(e) => patchStore(i, { name: e.target.value })} />
                    </FieldLabel>
                    <FieldLabel label="Store website">
                      <input className={input} placeholder="https://www.example.com" value={s.url} onChange={(e) => patchStore(i, { url: e.target.value })} />
                    </FieldLabel>
                    <FieldLabel label="One short line" >
                      <input className={input} value={s.blurb} maxLength={140} onChange={(e) => patchStore(i, { blurb: e.target.value })} />
                    </FieldLabel>
                    <FieldLabel label="Logo (path or https link)" hint="Empty shows a plain letter instead.">
                      <input className={input} placeholder="/logos/store.png" value={s.logoUrl} onChange={(e) => patchStore(i, { logoUrl: e.target.value })} />
                    </FieldLabel>
                    <FieldLabel label="Guide page (optional)" hint="e.g. meesho → /shop-from-india/meesho. Ignored if no such guide exists.">
                      <input className={input} value={s.guideSlug} onChange={(e) => patchStore(i, { guideSlug: e.target.value })} />
                    </FieldLabel>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                      <Toggle on={s.enabled} onChange={(v) => patchStore(i, { enabled: v })} label="Listed" />
                      <Toggle on={s.showLogo} onChange={(v) => patchStore(i, { showLogo: v })} label="Show its logo" />
                      {!s.enabled && (
                        <span className="inline-flex items-center gap-1 text-xs text-ink/50">
                          <EyeOff size={12} /> hidden from shoppers
                        </span>
                      )}
                      {s.enabled && cfg.showLogos && !s.showLogo && (
                        <span className="inline-flex items-center gap-1 text-xs text-ink/50">
                          <Eye size={12} /> listed without logo
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" className={btnSmall} onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" className={btnSmall} onClick={() => move(i, 1)} disabled={i === cfg.stores.length - 1} aria-label="Move down">
                        <ArrowDown size={13} />
                      </button>
                      <button type="button" className={btnSmall} onClick={() => remove(i)} aria-label="Remove store">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
              {cfg.stores.length === 0 && <li className="text-sm text-ink/50">No stores. Add one, or the section stays empty and is hidden.</li>}
            </ul>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" className={btnPrimary} onClick={saveStores} disabled={busy === 'stores'}>
                {busy === 'stores' ? 'Saving…' : 'Save stores'}
              </button>
              {view.storesSaved && (
                <button type="button" className={btnSecondary} onClick={resetStores} disabled={busy === 'stores'}>
                  Back to built-in list
                </button>
              )}
              {storesMsg && <span className={`text-sm ${storesMsg.ok ? 'text-teal-deep' : 'text-red-700'}`}>{storesMsg.text}</span>}
            </div>
            {view.storesSaved && view.storesUpdatedAt && (
              <p className="text-xs text-ink/45">
                Last saved {when(view.storesUpdatedAt)}
                {view.storesUpdatedBy ? ` by ${view.storesUpdatedBy}` : ''}.
              </p>
            )}
          </div>
        </Section>
      </div>
    </PageShell>
  )
}
