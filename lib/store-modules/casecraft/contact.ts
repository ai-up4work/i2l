// lib/store-modules/casecraft/contact.ts
//
// The number Case Craft customers use to reach the shop about an order
// (calls and WhatsApp). Defaults to the shop's own number; set
// NEXT_PUBLIC_CASECRAFT_PHONE in .env to change it everywhere at once.
// This is separate from NEXT_PUBLIC_WHATSAPP_NUMBER, which stays Wishdrop's
// main support number for everything else.

const DEFAULT_CASECRAFT_PHONE = '0755354830'

const raw = (process.env.NEXT_PUBLIC_CASECRAFT_PHONE || '').trim()

/** As written in the settings, e.g. 0755354830. */
export const CASECRAFT_PHONE: string = raw || DEFAULT_CASECRAFT_PHONE

/** Digits only, international (Sri Lanka): 94755354830. */
export function casecraftPhoneIntl(): string {
  let d = CASECRAFT_PHONE.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = `94${d.slice(1)}`
  return d
}

export const casecraftTelHref = (): string => `tel:+${casecraftPhoneIntl()}`

export function casecraftWhatsAppHref(text?: string): string {
  return `https://wa.me/${casecraftPhoneIntl()}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}
