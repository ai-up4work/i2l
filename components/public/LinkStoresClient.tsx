'use client'

// "Stores you can shop from" for client-side pages (/stores). Same list and
// wording as the server section on /shop-from-india, fetched from
// /api/link-stores. Renders nothing while loading or when the section is off.

import { ArrowUpRight } from 'lucide-react'
import LinkStoreLogo from '@/components/public/LinkStoreLogo'
import { useLinkStores } from '@/hooks/useLinkStores'

export default function LinkStoresClient() {
  const data = useLinkStores()
  if (!data || data.stores.length === 0) return null
  return (
    <section className="pb-12 sm:pb-16">
      <div className="mb-6 max-w-2xl">
        {data.eyebrow && <p className="font-body text-[11px] font-semibold uppercase tracking-[0.2em] text-teal-deep">{data.eyebrow}</p>}
        <h2 className="mt-2 font-display text-2xl font-semibold leading-tight text-indigo sm:text-3xl">{data.title}</h2>
        {data.intro && <p className="mt-2 font-body text-[15px] leading-relaxed text-ink/60">{data.intro}</p>}
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.stores.map((s) => (
          <li key={s.id}>
            <a
              href={s.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="group flex h-full flex-col rounded-3xl bg-card p-4 ring-1 ring-ink/[0.08] transition-shadow hover:shadow-[0_20px_40px_-24px_rgba(8,39,79,0.35)]"
            >
              <div className="flex items-center gap-3">
                <LinkStoreLogo name={s.name} logo={s.logo} />
                <h3 className="min-w-0 flex-1 truncate font-display text-base font-semibold text-indigo">{s.name}</h3>
                <ArrowUpRight size={16} className="flex-none text-teal-deep" />
              </div>
              {s.blurb && <p className="mt-2.5 font-body text-[13px] leading-relaxed text-ink/60">{s.blurb}</p>}
            </a>
          </li>
        ))}
      </ul>
      {data.disclaimer && <p className="mt-5 max-w-3xl font-body text-xs leading-relaxed text-ink/45">{data.disclaimer}</p>}
    </section>
  )
}
