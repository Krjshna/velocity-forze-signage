// Money helpers. All amounts are integer minor units (paise for INR).
export const CURRENCIES: Record<string, { symbol: string; locale: string; decimals: number }> = {
  INR: { symbol: '₹', locale: 'en-IN', decimals: 2 },
  USD: { symbol: '$', locale: 'en-US', decimals: 2 },
  AED: { symbol: 'AED ', locale: 'en-AE', decimals: 2 },
  GBP: { symbol: '£', locale: 'en-GB', decimals: 2 },
}

export function formatMoney(minor: number, currency = 'INR'): string {
  const c = CURRENCIES[currency] || CURRENCIES.INR
  const value = minor / 10 ** c.decimals
  try {
    return new Intl.NumberFormat(c.locale, {
      style: 'currency', currency,
      minimumFractionDigits: Number.isInteger(value) ? 0 : c.decimals,
      maximumFractionDigits: c.decimals,
    }).format(value)
  } catch {
    return `${c.symbol}${value.toFixed(2)}`
  }
}

/** Parse a user-entered price string ("249", "249.50") to minor units. Returns null when invalid. */
export function parsePriceInput(input: string, currency = 'INR'): number | null {
  const c = CURRENCIES[currency] || CURRENCIES.INR
  const raw = String(input).trim().replace(/,/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null
  const [whole, frac = ''] = raw.split('.')
  const minor = Number(whole) * 10 ** c.decimals + Number((frac + '00').slice(0, c.decimals))
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > 10_000_000_000) return null
  return minor
}

export function minorToInput(minor: number, currency = 'INR'): string {
  const c = CURRENCIES[currency] || CURRENCIES.INR
  return (minor / 10 ** c.decimals).toFixed(c.decimals).replace(/\.00$/, '')
}
