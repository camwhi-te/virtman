import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api"
import type { VmScope } from "./scope"

export const METRIC_RANGES = ["1h", "24h", "7d", "30d"] as const
export type MetricRange = (typeof METRIC_RANGES)[number]

/** One bucket of a chart (src/vms/metrics/metrics.ts). Nulls: the VM wasn't running. */
export interface MetricPoint {
  t: string
  /** 0–1 of the VM's vCPUs. */
  cpu: number | null
  memoryUsedMib: number | null
  memoryTotalMib: number | null
  /** Bytes per second. */
  netIn: number | null
  netOut: number | null
  diskRead: number | null
  diskWrite: number | null
}

export interface MetricHistory {
  range: MetricRange
  stepSeconds: number
  /** How often the background worker samples; 0 when it's off. */
  intervalSeconds: number
  points: MetricPoint[]
}

/** The VM right now, straight from Proxmox. */
export interface LiveMetrics extends Omit<MetricPoint, "t"> {
  at: string
  status: string
  uptime: number
  cpus: number | null
}

/** How often an open page asks for live use. */
export const LIVE_POLL_MS = 5_000

const metricKeys = {
  history: (scope: VmScope, id: string, range: MetricRange) => [...scope.key, "metrics", id, range] as const,
  live: (scope: VmScope, id: string) => [...scope.key, "metrics-live", id] as const,
  trail: (scope: VmScope, id: string) => [...scope.key, "metrics-trail", id] as const,
}

const metricsUrl = (scope: VmScope, id: string) => `${scope.api}/${encodeURIComponent(id)}/metrics`

/** The background samples over a range, refetched as new ones come in. */
export function useVmMetrics(scope: VmScope, id: string, range: MetricRange) {
  return useQuery({
    queryKey: metricKeys.history(scope, id, range),
    queryFn: () => api<MetricHistory>(`${metricsUrl(scope, id)}?range=${range}`),
    placeholderData: keepPreviousData,
    refetchInterval: range === "1h" || range === "24h" ? 60_000 : 5 * 60_000,
  })
}

/**
 * Live use every few seconds while the page is open (and visible: polling
 * pauses in a background tab). Each reading is also kept in a trail of the
 * last hour, so the 1-hour chart can draw between the background samples.
 */
export function useVmLiveMetrics(scope: VmScope, id: string) {
  const queryClient = useQueryClient()
  const live = useQuery({
    queryKey: metricKeys.live(scope, id),
    queryFn: async () => {
      const reading = await api<LiveMetrics>(`${metricsUrl(scope, id)}/live`)
      queryClient.setQueryData<LiveMetrics[]>(metricKeys.trail(scope, id), (old = []) => {
        const cutoff = Date.now() - 3600_000
        const kept = old.filter((r) => Date.parse(r.at) >= cutoff && r.at !== reading.at)
        return [...kept, reading]
      })
      return reading
    },
    refetchInterval: LIVE_POLL_MS,
    retry: false,
  })
  const trail = useQuery({
    queryKey: metricKeys.trail(scope, id),
    queryFn: () => [] as LiveMetrics[],
    initialData: [] as LiveMetrics[],
    staleTime: Infinity,
  })
  return { live, trail: trail.data }
}
