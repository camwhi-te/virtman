import type { ReactNode } from "react"
import { useSearchParams } from "react-router"
import { Area, AreaChart, CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts"

import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, type ChartConfig } from "@/components/ui/chart"
import { Skeleton } from "@/components/ui/skeleton"
import {
  LIVE_POLL_MS,
  METRIC_RANGES,
  useVmLiveMetrics,
  useVmMetrics,
  type LiveMetrics,
  type MetricHistory,
  type MetricPoint,
  type MetricRange,
} from "./metrics-api"
import {
  formatBitsPerSecond,
  formatBytesPerSecond,
  formatPercent,
  pointTime,
  RANGE_LABELS,
  tickBits,
  tickBytes,
  tickMib,
  tickTime,
} from "./metrics-format"
import type { VmScope } from "./scope"
import type { Vm } from "./types"
import { formatCpu, formatMib } from "./vm-badges"

const RANGE_MS: Record<MetricRange, number> = { "1h": 3600_000, "24h": 86400_000, "7d": 7 * 86400_000, "30d": 30 * 86400_000 }

/** A chart row: the bucket's start (ms) and its values. */
type Row = Omit<MetricPoint, "t"> & { x: number }

type MetricKey = "cpu" | "memoryUsedMib" | "netIn" | "netOut" | "diskRead" | "diskWrite"

interface Series {
  key: MetricKey
  label: string
  color: string
}

/**
 * A VM's CPU, memory, disk and network use in either area: charts of the
 * background samples over a range (kept in the URL as `?range=`), headed by
 * live values polled every few seconds while the page is open. On the
 * 1-hour range the live readings extend the line between samples.
 */
export function VmPerformance({ scope, vm }: { scope: VmScope; vm: Vm }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("range")
  const range: MetricRange = (METRIC_RANGES as readonly string[]).includes(requested ?? "") ? (requested as MetricRange) : "1h"
  const history = useVmMetrics(scope, vm.id, range)
  const { live, trail } = useVmLiveMetrics(scope, vm.id)

  const setRange = (next: MetricRange) =>
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current)
        if (next === "1h") params.delete("range")
        else params.set("range", next)
        return params
      },
      { replace: true }
    )

  // The latest fetch: charts are only drawn once history has loaded, so this is set by then.
  const now = Math.max(history.dataUpdatedAt, live.dataUpdatedAt)
  const xDomain: [number, number] = [now - RANGE_MS[range], now]
  const rows = history.data ? toRows(history.data, range === "1h" ? trail : []) : []
  const current = live.data?.status === "running" ? live.data : null
  const cpus = current?.cpus ?? vm.cores * vm.sockets

  return (
    <section aria-label="Performance" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Time range" className="inline-flex rounded-md border p-0.5">
          {METRIC_RANGES.map((r) => (
            <Button
              key={r}
              size="sm"
              variant={r === range ? "secondary" : "ghost"}
              aria-pressed={r === range}
              aria-label={RANGE_LABELS[r]}
              onClick={() => setRange(r)}
              className="font-mono"
            >
              {r}
            </Button>
          ))}
        </div>
        <LiveStatus live={live.data} error={live.error} intervalSeconds={history.data?.intervalSeconds} />
      </div>

      {history.isError && !history.data ? (
        <SectionError title="Performance data couldn't be loaded" error={history.error} onRetry={() => void history.refetch()} />
      ) : !history.data ? (
        <div role="status" aria-label="Loading performance data…" className="grid gap-6 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <MetricCard
              title="CPU"
              headline={formatPercent(current?.cpu ?? null)}
              description={`of ${cpus} vCPU${cpus === 1 ? "" : "s"} · ${formatCpu(vm)}`}
              series={[{ key: "cpu", label: "CPU", color: "var(--metric-1)" }]}
              rows={rows}
              range={range}
              xDomain={xDomain}
              yDomain={[0, 1]}
              yTick={(v) => `${Math.round(v * 100)}%`}
              format={formatPercent}
            />
            <MetricCard
              title="Memory"
              headline={current?.memoryUsedMib != null ? formatMib(current.memoryUsedMib) : "—"}
              description={`in use of ${formatMib(current?.memoryTotalMib ?? vm.memoryMib)}`}
              series={[{ key: "memoryUsedMib", label: "Memory in use", color: "var(--metric-1)" }]}
              rows={rows}
              range={range}
              xDomain={xDomain}
              yDomain={[0, Math.max(vm.memoryMib, ...rows.map((r) => r.memoryTotalMib ?? 0))]}
              yTick={tickMib}
              format={(v) => (v === null ? "—" : formatMib(Math.round(v)))}
            />
            <MetricCard
              title="Disk I/O"
              headline={<PairHeadline a={formatBytesPerSecond(current?.diskRead ?? null)} b={formatBytesPerSecond(current?.diskWrite ?? null)} />}
              description="read · write"
              series={[
                { key: "diskRead", label: "Read", color: "var(--metric-1)" },
                { key: "diskWrite", label: "Write", color: "var(--metric-2)" },
              ]}
              rows={rows}
              range={range}
              xDomain={xDomain}
              yTick={tickBytes}
              format={formatBytesPerSecond}
            />
            <MetricCard
              title="Network"
              headline={<PairHeadline a={formatBitsPerSecond(current?.netIn ?? null)} b={formatBitsPerSecond(current?.netOut ?? null)} />}
              description="in · out"
              series={[
                { key: "netIn", label: "In", color: "var(--metric-1)" },
                { key: "netOut", label: "Out", color: "var(--metric-2)" },
              ]}
              rows={rows}
              range={range}
              xDomain={xDomain}
              yTick={tickBits}
              format={formatBitsPerSecond}
            />
          </div>
          <DataTable rows={rows} range={range} />
        </>
      )}
    </section>
  )
}

/** Where the live values come from, and whether they're arriving. */
function LiveStatus({ live, error, intervalSeconds }: { live?: LiveMetrics; error: Error | null; intervalSeconds?: number }) {
  const sampling =
    intervalSeconds === undefined ? null
    : intervalSeconds === 0 ? "History isn't being recorded"
    : `History sampled every ${intervalSeconds === 60 ? "minute" : `${intervalSeconds} s`}`
  let state: ReactNode
  if (error) {
    state = (
      <span className="text-destructive" title={error.message}>
        Live data unavailable
      </span>
    )
  } else if (!live) {
    state = <span>Connecting…</span>
  } else if (live.status === "running") {
    state = (
      <span className="inline-flex items-center gap-1.5">
        <span className="relative flex size-2" aria-hidden="true">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-online opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-online" />
        </span>
        Live, every {LIVE_POLL_MS / 1000} s
      </span>
    )
  } else {
    state = <span>Not running</span>
  }
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" aria-live="polite">
      {state}
      {sampling ? <span aria-hidden="true">·</span> : null}
      {sampling}
    </p>
  )
}

/** Two live values side by side, for the read/write and in/out cards. */
function PairHeadline({ a, b }: { a: string; b: string }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{a}</span>
      <span className="text-base font-normal text-muted-foreground" aria-hidden="true">
        /
      </span>
      <span>{b}</span>
    </span>
  )
}

function MetricCard({
  title,
  headline,
  description,
  series,
  rows,
  range,
  xDomain,
  yDomain,
  yTick,
  format,
}: {
  title: string
  /** The live value, shown large. */
  headline: ReactNode
  description: string
  series: Series[]
  rows: Row[]
  range: MetricRange
  xDomain: [number, number]
  yDomain?: [number, number]
  yTick: (v: number) => string
  format: (v: number | null) => string
}) {
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]))
  const empty = !rows.some((r) => series.some((s) => r[s.key] !== null))
  const ChartKind = series.length === 1 ? AreaChart : LineChart

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <div className="font-mono text-2xl font-semibold tracking-tight text-foreground">{headline}</div>
        <CardDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{description}</span>
          {series.length > 1 ? <Legend series={series} /> : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="relative">
        <ChartContainer
          config={config}
          className="aspect-auto h-48 w-full"
          role="img"
          aria-label={`${title} over the last ${RANGE_LABELS[range]}`}
        >
          <ChartKind data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="0" className="stroke-border/60" />
            <XAxis
              dataKey="x"
              type="number"
              scale="time"
              domain={xDomain}
              tickFormatter={tickTime(range)}
              tickLine={false}
              axisLine={false}
              minTickGap={40}
              tickMargin={8}
            />
            <YAxis
              domain={yDomain ?? [0, "auto"]}
              tickFormatter={yTick}
              tickLine={false}
              axisLine={false}
              width={48}
              tickCount={4}
              allowDecimals
            />
            <Tooltip
              cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1, strokeDasharray: "3 3" }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as Row | undefined
                if (!active || !row) return null
                return <TooltipCard time={pointTime(range, row.x)} series={series} row={row} format={format} />
              }}
            />
            {series.map((s) =>
              series.length === 1 ? (
                <Area
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stroke={s.color}
                  strokeWidth={2}
                  fill={s.color}
                  fillOpacity={0.12}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ) : (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stroke={s.color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              )
            )}
          </ChartKind>
        </ChartContainer>
        {empty ? (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            No data in the last {RANGE_LABELS[range]}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

function Legend({ series }: { series: Series[] }) {
  return (
    <span className="flex items-center gap-3">
      {series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </span>
      ))}
    </span>
  )
}

function TooltipCard({ time, series, row, format }: { time: string; series: Series[]; row: Row; format: (v: number | null) => string }) {
  return (
    <div className="grid min-w-36 gap-1.5 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <div className="font-medium">{time}</div>
      {series.map((s) => (
        <div key={s.key} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-[2px]" style={{ background: s.color }} aria-hidden="true" />
            {s.label}
          </span>
          <span className="font-mono tabular-nums">{format(row[s.key])}</span>
        </div>
      ))}
    </div>
  )
}

/** The same numbers as a table, for screen readers and anyone who wants exact values. */
function DataTable({ rows, range }: { rows: Row[]; range: MetricRange }) {
  const filled = rows.filter((r) => r.cpu !== null).reverse()
  return (
    <details className="rounded-md border bg-card text-sm">
      <summary className="cursor-pointer px-4 py-2.5 text-muted-foreground hover:text-foreground">
        Show as a table ({filled.length} {filled.length === 1 ? "row" : "rows"})
      </summary>
      <div className="max-h-96 overflow-auto border-t">
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr>
              {["Time", "CPU", "Memory", "Disk read", "Disk write", "Net in", "Net out"].map((h) => (
                <th key={h} scope="col" className="px-4 py-2 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono text-xs">
            {filled.map((r) => (
              <tr key={r.x} className="border-t">
                <td className="px-4 py-1.5 whitespace-nowrap">{pointTime(range, r.x)}</td>
                <td className="px-4 py-1.5">{formatPercent(r.cpu)}</td>
                <td className="px-4 py-1.5 whitespace-nowrap">{r.memoryUsedMib === null ? "—" : formatMib(Math.round(r.memoryUsedMib))}</td>
                <td className="px-4 py-1.5 whitespace-nowrap">{formatBytesPerSecond(r.diskRead)}</td>
                <td className="px-4 py-1.5 whitespace-nowrap">{formatBytesPerSecond(r.diskWrite)}</td>
                <td className="px-4 py-1.5 whitespace-nowrap">{formatBitsPerSecond(r.netIn)}</td>
                <td className="px-4 py-1.5 whitespace-nowrap">{formatBitsPerSecond(r.netOut)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/**
 * The history as chart rows, extended with live readings newer than the last
 * sampled bucket. Buckets after that point are dropped so an empty one
 * doesn't break the live line.
 */
function toRows(history: MetricHistory, trail: LiveMetrics[]): Row[] {
  const rows: Row[] = history.points.map(({ t, ...values }) => ({ x: Date.parse(t), ...values }))
  if (!trail.length) return rows
  const lastSampled = rows.findLast((r) => r.cpu !== null)
  const liveFrom = lastSampled ? lastSampled.x + history.stepSeconds * 1000 : Date.parse(trail[0].at)
  const liveRows: Row[] = trail
    .filter((r) => Date.parse(r.at) >= liveFrom)
    .map((r) => ({
      x: Date.parse(r.at),
      cpu: r.cpu,
      memoryUsedMib: r.memoryUsedMib,
      memoryTotalMib: r.memoryTotalMib,
      netIn: r.netIn,
      netOut: r.netOut,
      diskRead: r.diskRead,
      diskWrite: r.diskWrite,
    }))
  if (!liveRows.length) return rows
  return [...rows.filter((r) => r.x < liveRows[0].x && (r.x < liveFrom || r.cpu !== null)), ...liveRows]
}
