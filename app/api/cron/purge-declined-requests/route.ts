// app/api/cron/purge-declined-requests/route.ts
//
// Yearly clean-up of old declined requests, called by Vercel Cron on 1 January
// (vercel.json). Vercel sends `Authorization: Bearer <CRON_SECRET>`; any other
// caller gets 401. Add ?dry=1 to preview what would be deleted without deleting.
// Retention (default 6 months) is DECLINED_REQUEST_RETENTION_MONTHS.
// See lib/purge-declined-requests.ts.

import { NextRequest, NextResponse } from 'next/server'
import { purgeDeclinedRequests } from '@/lib/purge-declined-requests'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not authorised' }, { status: 401 })
  }
  if (process.env.DECLINED_REQUEST_PURGE_DISABLED === '1') {
    return NextResponse.json({ status: 'disabled', message: 'DECLINED_REQUEST_PURGE_DISABLED is set; nothing was deleted.' })
  }
  const dryRun = req.nextUrl.searchParams.get('dry') === '1'
  const report = await purgeDeclinedRequests({ dryRun })
  return NextResponse.json(report, { status: report.errors.length ? 500 : 200 })
}
