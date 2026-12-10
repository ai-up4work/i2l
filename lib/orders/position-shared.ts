// lib/orders/position-shared.ts
//
// Pure (browser + server) vocabulary for where an order sits in the
// warehouse pipeline. The server-side writes live in lib/orders/position.ts.

export type Substage = 'qc_pending' | 'qc_passed' | 'packed' | 'in_transit'

export type OrderPosition = 'ordered' | 'qc' | 'pack-label' | 'export-bin' | 'in-transit' | 'shipped' | 'delivered'

export const POSITIONS: OrderPosition[] = ['ordered', 'qc', 'pack-label', 'export-bin', 'in-transit', 'shipped', 'delivered']

export const POSITION_LABEL: Record<OrderPosition, string> = {
  ordered: 'Ordered',
  qc: 'Quality check',
  'pack-label': 'Pack & label',
  'export-bin': 'Export bin',
  'in-transit': 'In transit',
  shipped: 'Shipped (in Sri Lanka)',
  delivered: 'Delivered',
}


export function currentPosition(stage: string, substage: Substage | null): OrderPosition | null {
  if (stage === 'ordered') return 'ordered'
  if (stage === 'quality_check') {
    if (substage === 'in_transit') return 'in-transit'
    if (substage === 'packed') return 'export-bin'
    if (substage === 'qc_passed') return 'pack-label'
    return 'qc'
  }
  if (stage === 'shipped') return 'shipped'
  if (stage === 'delivered') return 'delivered'
  return null // cancelled
}

/** The next step in the pipeline. Local Sri Lankan shop orders skip the export steps. */
export function nextPosition(pos: OrderPosition, isLocal: boolean): OrderPosition | null {
  if (isLocal && pos === 'qc') return 'shipped'
  const i = POSITIONS.indexOf(pos)
  return i >= 0 && i < POSITIONS.length - 1 ? POSITIONS[i + 1] : null
}

