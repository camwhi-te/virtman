const money = new Map<string, Intl.NumberFormat>()

/** 700, "gbp" → "£7.00". Amounts are in the currency's smallest unit, as Stripe keeps them. */
export function formatMoney(amount: number, currency: string): string {
  const code = currency.toUpperCase()
  let format = money.get(code)
  if (!format) {
    format = new Intl.NumberFormat(undefined, { style: "currency", currency: code })
    money.set(code, format)
  }
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2
  return format.format(amount / 10 ** digits)
}

/** "month", 1 → "month"; "month", 3 → "3 months". */
export function describeInterval(interval: string, count: number): string {
  return count === 1 ? interval : `${count} ${interval}s`
}

/** "Monthly", "Every 3 months", "Yearly". */
export function periodLabel(interval: string, count: number): string {
  if (count === 1) {
    return { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[interval] ?? `Every ${interval}`
  }
  if (interval === "month" && count === 3) return "Quarterly"
  return `Every ${count} ${interval}s`
}

/** "£7.00 / month", "£20.00 / 3 months". */
export function formatPrice(amount: number, currency: string, interval: string, count: number): string {
  return `${formatMoney(amount, currency)} / ${describeInterval(interval, count)}`
}

/** How many minor units the currency has after the point: 2 for GBP, 0 for JPY. */
export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2
}

/** "7.50", "gbp" → 750; null when it isn't an amount in that currency. */
export function parseMoney(text: string, currency: string): number | null {
  const digits = currencyDigits(currency)
  const value = text.trim().replace(/,/g, "")
  const pattern = digits ? new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`) : /^\d+$/
  if (!pattern.test(value)) return null
  const [whole, fraction = ""] = value.split(".")
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || 0)
}
