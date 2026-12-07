// app/api/link-stores/route.ts
//
// Public. The "stores you can shop from" list as shoppers should see it:
// only listed stores, with each logo already resolved (empty when hidden in
// Admin -> Super Admin -> Store lookup). Used by the client-side /stores page
// and the Shop menu; /shop-from-india renders the same list on the server.

import { NextResponse } from 'next/server'
import { visibleLinkStores } from '@/lib/link-stores'
import { loadLinkStores } from '@/lib/link-stores-server'

export async function GET() {
  const config = await loadLinkStores()
  const stores = visibleLinkStores(config).map((s) => ({
    id: s.id,
    name: s.name,
    url: s.url,
    logo: s.logo,
    blurb: s.blurb,
    guideSlug: s.guideSlug,
  }))
  return NextResponse.json(
    {
      eyebrow: config.eyebrow,
      title: config.title,
      intro: config.intro,
      disclaimer: config.disclaimer,
      stores,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } },
  )
}
