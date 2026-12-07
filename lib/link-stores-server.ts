// lib/link-stores-server.ts
//
// SERVER-ONLY. The saved "stores you can shop from" list. Cached across
// requests and cleared the moment a Super Admin saves (revalidateTag), so a
// hidden logo disappears from the site at once. Falls back to the built-in
// defaults when nothing is saved or the database can't be reached.

import 'server-only'
import { unstable_cache } from 'next/cache'
import { DEFAULT_LINK_STORES, normalizeLinkStores, type LinkStoresConfig } from '@/lib/link-stores'
import { readSetting } from '@/lib/site-settings-server'

export const LINK_STORES_KEY = 'link-stores'
export const LINK_STORES_TAG = 'link-stores'

export type LinkStoresRecord = { config: LinkStoresConfig; saved: boolean; updatedAt: string | null; updatedBy: string | null }

async function read(): Promise<LinkStoresRecord> {
  const row = await readSetting(LINK_STORES_KEY)
  if (!row) return { config: DEFAULT_LINK_STORES, saved: false, updatedAt: null, updatedBy: null }
  return { config: normalizeLinkStores(row.value), saved: true, updatedAt: row.updatedAt, updatedBy: row.updatedBy }
}

const cachedRead = unstable_cache(read, ['link-stores-v1'], { tags: [LINK_STORES_TAG], revalidate: 600 })

export async function loadLinkStoresRecord(): Promise<LinkStoresRecord> {
  try {
    return await cachedRead()
  } catch {
    return read()
  }
}

export async function loadLinkStores(): Promise<LinkStoresConfig> {
  return (await loadLinkStoresRecord()).config
}
