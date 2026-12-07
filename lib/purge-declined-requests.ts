// lib/purge-declined-requests.ts
//
// Removes old declined requests for good. A request counts as old when it is
// declined ('rejected' in the database) AND nothing has happened on it for
// RETENTION months: its submission date and the latest chat message tagged
// to it are both older than the cut-off. A declined request that was only
// declined yesterday is therefore never deleted, however long ago it was
// submitted. Requests that became an order are left alone.
//
// Deleting a request also removes its quote history (cascade). Its chat
// messages stay in the customer's conversation, just without the request tag.
// Its screenshot / photo files are cleaned up later by the media sweep.

import { createServiceRoleClient } from '@/lib/supabase/server'

export const DEFAULT_RETENTION_MONTHS = 6
const BATCH = 200

export type PurgeReport = {
  dryRun: boolean
  retentionMonths: number
  cutoff: string
  candidates: number
  deleted: number
  skippedRecentActivity: number
  skippedHasOrder: number
  sample: string[]
  errors: string[]
}

export function retentionMonths(): number {
  const n = Number(process.env.DECLINED_REQUEST_RETENTION_MONTHS)
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_RETENTION_MONTHS
}

export async function purgeDeclinedRequests({ dryRun = false }: { dryRun?: boolean } = {}): Promise<PurgeReport> {
  const months = retentionMonths()
  const cutoffDate = new Date()
  cutoffDate.setMonth(cutoffDate.getMonth() - months)
  const cutoff = cutoffDate.toISOString()
  const report: PurgeReport = {
    dryRun,
    retentionMonths: months,
    cutoff,
    candidates: 0,
    deleted: 0,
    skippedRecentActivity: 0,
    skippedHasOrder: 0,
    sample: [],
    errors: [],
  }
  const admin = createServiceRoleClient()

  try {
    // Declined and submitted before the cut-off.
    const { data: old, error } = await admin
      .from('requests')
      .select('id, display_id')
      .eq('status', 'rejected')
      .lt('submitted_at', cutoff)
      .limit(5000)
    if (error) throw new Error(error.message)
    const rows = (old ?? []) as { id: string; display_id: string }[]
    report.candidates = rows.length

    const deletable: { id: string; display_id: string }[] = []
    for (let i = 0; i < rows.length; i += BATCH) {
      const part = rows.slice(i, i + BATCH)
      const ids = part.map((r) => r.id)

      // Anything said on the request since the cut-off keeps it.
      const { data: recent, error: e1 } = await admin
        .from('chat_messages')
        .select('request_id')
        .in('request_id', ids)
        .gte('created_at', cutoff)
      if (e1) throw new Error(e1.message)
      const active = new Set(((recent ?? []) as { request_id: string }[]).map((m) => m.request_id))

      // Never delete a request an order was made from.
      const { data: ordered, error: e2 } = await admin.from('orders').select('request_id').in('request_id', ids)
      if (e2) throw new Error(e2.message)
      const hasOrder = new Set(((ordered ?? []) as { request_id: string }[]).map((o) => o.request_id))

      for (const r of part) {
        if (hasOrder.has(r.id)) report.skippedHasOrder++
        else if (active.has(r.id)) report.skippedRecentActivity++
        else deletable.push(r)
      }
    }

    report.sample = deletable.slice(0, 20).map((r) => r.display_id)
    if (dryRun) return report

    for (let i = 0; i < deletable.length; i += BATCH) {
      const ids = deletable.slice(i, i + BATCH).map((r) => r.id)
      const { error: delErr } = await admin.from('requests').delete().in('id', ids)
      if (delErr) report.errors.push(delErr.message)
      else report.deleted += ids.length
    }
  } catch (e) {
    report.errors.push((e as Error).message)
  }
  return report
}
