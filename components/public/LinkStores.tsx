// components/public/LinkStores.tsx
//
// "Stores you can shop from" — links to big and small stores that are not
// affiliated with Wishdrop, so shoppers can browse them and bring back a
// product link. Wording, links, logos and visibility all come from the admin
// (Super Admin -> Store lookup); nothing here is hardcoded. Renders nothing
// when the section is switched off or has no visible stores.

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Section } from '@/components/public/PageKit'
import LinkStoreLogo from '@/components/public/LinkStoreLogo'
import { visibleLinkStores } from '@/lib/link-stores'
import { loadLinkStores } from '@/lib/link-stores-server'
import { getStoreGuide } from '@/content/store-guides'

export default async function LinkStores() {
  const config = await loadLinkStores()
  const stores = visibleLinkStores(config)
  if (stores.length === 0) return null

  return (
    <Section eyebrow={config.eyebrow} title={config.title} intro={config.intro || undefined} id="stores">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stores.map((s) => (
          <li key={s.id} className="flex flex-col rounded-3xl bg-card p-4 ring-1 ring-ink/[0.08]">
            <div className="flex items-center gap-3">
              <LinkStoreLogo name={s.name} logo={s.logo} />
              <h3 className="min-w-0 truncate font-display text-base font-semibold text-indigo">{s.name}</h3>
            </div>
            {s.blurb && <p className="mt-2.5 flex-1 font-body text-[13px] leading-relaxed text-ink/60">{s.blurb}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 font-body text-sm font-semibold text-teal-deep hover:underline"
              >
                Browse store <ArrowUpRight size={14} />
              </a>
              {s.guideSlug && getStoreGuide(s.guideSlug) && (
                <Link href={`/shop-from-india/${s.guideSlug}`} className="font-body text-[13px] font-medium text-ink/55 hover:text-ink">
                  How to buy
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      {config.disclaimer && <p className="mt-5 max-w-3xl font-body text-xs leading-relaxed text-ink/45">{config.disclaimer}</p>}
    </Section>
  )
}
