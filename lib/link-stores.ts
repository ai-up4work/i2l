// lib/link-stores.ts
//
// Shared (browser + server) shape of the "stores you can shop from" list:
// big or small stores that are NOT affiliated with Wishdrop. Shoppers browse
// the store's own site, copy a product link back to Wishdrop and get a price.
//
// Edited by a Super Admin at Admin -> Super Admin -> Store lookup. Everything
// that could draw a copyright or branding complaint can be switched off there
// without a deploy: the whole section, one store, one store's logo, or every
// logo at once. The disclaimer and all wording are editable too.

export type LinkStore = {
  id: string
  name: string
  /** The store's own website (opens in a new tab). */
  url: string
  /** '/logos/x.png' or an https:// image. Empty = a letter tile. */
  logoUrl: string
  /** Show this store's logo (the global switch can still hide all). */
  showLogo: boolean
  /** Listed to shoppers at all. */
  enabled: boolean
  /** One short line, e.g. "Fashion, home and beauty". */
  blurb: string
  /** Optional /shop-from-india/<slug> guide to link to. */
  guideSlug: string
}

export type LinkStoresConfig = {
  /** The whole section on the site. */
  enabled: boolean
  /** Master switch: false hides every logo, whatever each store says. */
  showLogos: boolean
  eyebrow: string
  title: string
  intro: string
  /** Shown under the list. */
  disclaimer: string
  stores: LinkStore[]
}

export const LIMITS = { stores: 60, name: 60, blurb: 140, text: 400 } as const

const DEFAULT_STORES: Omit<LinkStore, 'enabled' | 'showLogo'>[] = [
  { id: 'amazon-india', name: 'Amazon India', url: 'https://www.amazon.in', logoUrl: '/logos/amazon.png', blurb: 'Electronics, books, home and everyday essentials.', guideSlug: 'amazon-india' },
  { id: 'flipkart', name: 'Flipkart', url: 'https://www.flipkart.com', logoUrl: '/logos/flipkart.png', blurb: 'Fashion, mobiles, appliances and more.', guideSlug: 'flipkart' },
  { id: 'myntra', name: 'Myntra', url: 'https://www.myntra.com', logoUrl: '/logos/myntra.png', blurb: 'Fashion and lifestyle brands.', guideSlug: 'myntra' },
  { id: 'ajio', name: 'AJIO', url: 'https://www.ajio.com', logoUrl: '/logos/ajio.png', blurb: 'Trend-led fashion and exclusive labels.', guideSlug: 'ajio' },
  { id: 'nykaa', name: 'Nykaa', url: 'https://www.nykaa.com', logoUrl: '/logos/nykaa.png', blurb: 'Beauty, skincare and personal care.', guideSlug: 'nykaa' },
  { id: 'meesho', name: 'Meesho', url: 'https://www.meesho.com', logoUrl: '/logos/meesho.png', blurb: 'Very low prices from small sellers.', guideSlug: 'meesho' },
  { id: 'firstcry', name: 'FirstCry', url: 'https://www.firstcry.com', logoUrl: '/logos/firstcry.png', blurb: 'Baby and kids clothing, toys and essentials.', guideSlug: 'firstcry' },
  { id: 'tata-cliq', name: 'Tata CLiQ', url: 'https://www.tatacliq.com', logoUrl: '/logos/tata-cliq.png', blurb: 'Fashion, electronics and luxury.', guideSlug: 'tata-cliq' },
]

export const DEFAULT_LINK_STORES: LinkStoresConfig = {
  enabled: true,
  showLogos: true,
  eyebrow: 'Browse and shop',
  title: 'Stores you can shop from',
  intro:
    'Browse any of these stores, copy the product link, and send it to us. We buy it in India, check it and deliver it to you. You can also send a link from any other online store.',
  disclaimer:
    'Wishdrop is an independent service and is not affiliated with, endorsed by or sponsored by these stores. Store names and logos belong to their owners. Links open the store’s own website.',
  stores: DEFAULT_STORES.map((s) => ({ ...s, enabled: true, showLogo: true })),
}

// ── cleaning ──────────────────────────────────────────────────────────────

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function cleanUrl(v: unknown): string {
  const s = clip(v, 500)
  if (!s) return ''
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString().replace(/\/$/, '') : ''
  } catch {
    return ''
  }
}

function cleanLogo(v: unknown): string {
  const s = clip(v, 500)
  if (!s) return ''
  if (s.startsWith('/') && !s.startsWith('//')) return s
  try {
    return new URL(s).protocol === 'https:' ? s : ''
  } catch {
    return ''
  }
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

export function normalizeLinkStores(raw: unknown): LinkStoresConfig {
  const d = DEFAULT_LINK_STORES
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Record<string, unknown>
  const list = Array.isArray(r.stores) ? r.stores : null
  const seen = new Set<string>()
  const stores: LinkStore[] = []
  for (const item of list ?? []) {
    if (!item || typeof item !== 'object') continue
    const s = item as Record<string, unknown>
    const name = clip(s.name, LIMITS.name)
    const url = cleanUrl(s.url)
    if (!name || !url) continue
    let id = slugify(clip(s.id, 60)) || slugify(name) || `store-${stores.length + 1}`
    while (seen.has(id)) id = `${id}-2`
    seen.add(id)
    stores.push({
      id,
      name,
      url,
      logoUrl: cleanLogo(s.logoUrl),
      showLogo: s.showLogo !== false,
      enabled: s.enabled !== false,
      blurb: clip(s.blurb, LIMITS.blurb),
      guideSlug: slugify(clip(s.guideSlug, 60)),
    })
    if (stores.length >= LIMITS.stores) break
  }
  return {
    enabled: r.enabled !== false,
    showLogos: r.showLogos !== false,
    eyebrow: clip(r.eyebrow, 60) || d.eyebrow,
    title: clip(r.title, 120) || d.title,
    intro: r.intro === '' ? '' : clip(r.intro, LIMITS.text) || d.intro,
    disclaimer: r.disclaimer === '' ? '' : clip(r.disclaimer, LIMITS.text) || d.disclaimer,
    stores: list ? stores : d.stores,
  }
}

/** What a shopper actually sees: enabled stores, with logos resolved. */
export function visibleLinkStores(config: LinkStoresConfig): (LinkStore & { logo: string })[] {
  if (!config.enabled) return []
  return config.stores
    .filter((s) => s.enabled)
    .map((s) => ({ ...s, logo: config.showLogos && s.showLogo ? s.logoUrl : '' }))
}
