// lib/site-settings-server.ts
//
// SERVER-ONLY. Reads/writes one row of public.site_settings
// (data/wishdrop-site-settings.sql). A missing table or an unreachable
// database reads as "nothing saved", so the built-in defaults apply.

import 'server-only'
import { createServiceRoleClient } from '@/lib/supabase/server'

export type SettingRow = { value: unknown; updatedAt: string | null; updatedBy: string | null }

/** Table missing: Postgres 42P01, or PostgREST's schema-cache error. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '')
}

export async function readSetting(key: string): Promise<SettingRow | null> {
  try {
    const admin = createServiceRoleClient()
    const { data, error } = await admin
      .from('site_settings' as never)
      .select('value, updated_at, updated_by_name')
      .eq('key', key)
      .maybeSingle()
    if (error) throw error
    if (!data) return null
    const row = data as unknown as { value: unknown; updated_at: string | null; updated_by_name: string | null }
    return { value: row.value, updatedAt: row.updated_at, updatedBy: row.updated_by_name }
  } catch (err) {
    console.error(`[site-settings] ${key} — using defaults:`, err instanceof Error ? err.message : err)
    return null
  }
}

export async function writeSetting(key: string, value: unknown, by: string): Promise<{ ok: true } | { ok: false; error: string; needsMigration?: boolean }> {
  const admin = createServiceRoleClient()
  const { error } = await admin
    .from('site_settings' as never)
    .upsert({ key, value, updated_at: new Date().toISOString(), updated_by_name: by } as never, { onConflict: 'key' })
  if (error) {
    if (isMissingTable(error)) return { ok: false, needsMigration: true, error: 'The database needs an update first: run data/wishdrop-site-settings.sql in Supabase.' }
    return { ok: false, error: 'Could not save. Please try again.' }
  }
  return { ok: true }
}

export async function deleteSetting(key: string): Promise<boolean> {
  try {
    const admin = createServiceRoleClient()
    const { error } = await admin.from('site_settings' as never).delete().eq('key', key)
    return !error
  } catch {
    return false
  }
}
