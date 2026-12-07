'use client'

// The public "stores you can shop from" list (GET /api/link-stores).
// One fetch is shared by everything on the page (menu + /stores) and kept
// for a minute, so opening the menu never re-downloads it.

import { useEffect, useState } from 'react'

export type PublicLinkStore = { id: string; name: string; url: string; logo: string; blurb: string; guideSlug: string }
export type PublicLinkStores = { eyebrow: string; title: string; intro: string; disclaimer: string; stores: PublicLinkStore[] }

let cache: { at: number; data: PublicLinkStores } | null = null
let inflight: Promise<PublicLinkStores | null> | null = null

function load(): Promise<PublicLinkStores | null> {
  if (cache && Date.now() - cache.at < 60_000) return Promise.resolve(cache.data)
  if (!inflight) {
    inflight = fetch('/api/link-stores')
      .then((r) => (r.ok ? (r.json() as Promise<PublicLinkStores>) : null))
      .then((d) => {
        if (d && Array.isArray(d.stores)) cache = { at: Date.now(), data: d }
        return d
      })
      .catch(() => null)
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

export function useLinkStores(): PublicLinkStores | null {
  const [data, setData] = useState<PublicLinkStores | null>(cache?.data ?? null)
  useEffect(() => {
    let alive = true
    load().then((d) => alive && d && setData(d))
    return () => {
      alive = false
    }
  }, [])
  return data
}
