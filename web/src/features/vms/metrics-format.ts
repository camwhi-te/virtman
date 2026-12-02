import type { MetricRange } from "./metrics-api"

const UNITS = ["", "K", "M", "G", "T"]

function scaled(value: number, base: number): [number, string] {
  let i = 0
  while (Math.abs(value) >= base && i < UNITS.length - 1) {
    value /= base
    i++
  }
  return [value, UNITS[i]]
}

const digits = (n: number) => (n >= 100 || n === 0 ? 0 : n >= 10 ? 1 : 2)

/** Disk throughput: "12.5 MB/s". */
export function formatBytesPerSecond(bytes: number | null): string {
  if (bytes === null) return "—"
  const [n, unit] = scaled(bytes, 1000)
  return `${n.toFixed(digits(n))} ${unit}B/s`
}

/** Network throughput, in bits as links are sold: "84 Mbit/s". */
export function formatBitsPerSecond(bytes: number | null): string {
  if (bytes === null) return "—"
  const [n, unit] = scaled(bytes * 8, 1000)
  return `${n.toFixed(digits(n))} ${unit}bit/s`
}

/** "42%" of the VM's vCPUs. */
export function formatPercent(share: number | null): string {
  if (share === null) return "—"
  const pct = share * 100
  return `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`
}

/** Axis ticks: short and compact. */
export function tickBytes(bytes: number): string {
  const [n, unit] = scaled(bytes, 1000)
  return `${Number(n.toFixed(n >= 10 ? 0 : 1))}${unit}B`
}

export function tickBits(bytes: number): string {
  const [n, unit] = scaled(bytes * 8, 1000)
  return `${Number(n.toFixed(n >= 10 ? 0 : 1))}${unit}b`
}

export function tickMib(mib: number): string {
  return mib >= 1024 ? `${Number((mib / 1024).toFixed(1))}G` : `${Math.round(mib)}M`
}

const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" })
const dayTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
const withSeconds = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })

/** The x-axis label for a range. */
export function tickTime(range: MetricRange) {
  return (ms: number) => (range === "1h" || range === "24h" ? timeOfDay : dayMonth).format(ms)
}

/** A tooltip's heading: precise enough for the range's buckets. */
export function pointTime(range: MetricRange, ms: number): string {
  if (range === "1h") return withSeconds.format(ms)
  return dayTime.format(ms)
}

export const RANGE_LABELS: Record<MetricRange, string> = {
  "1h": "1 hour",
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
}
