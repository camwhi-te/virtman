import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"
import type { VmScope } from "./scope"
import type { PowerAction, Vm } from "./types"

type Query = Record<string, string | number | undefined>

/** Query keys under the scope's root: ["admin", "vms", …] or ["vms", …]. */
export const vmKeys = {
  list: (scope: VmScope, query: Query) => [...scope.key, "list", query] as const,
  detail: (scope: VmScope, id: string) => [...scope.key, "detail", id] as const,
}

const vmUrl = (scope: VmScope, id: string) => `${scope.api}/${encodeURIComponent(id)}`

/** A page of the scope's VMs. `T`: the shape that area's API returns. */
export function useVms<T extends Vm = Vm>(scope: VmScope, query: Query) {
  return useQuery({
    queryKey: vmKeys.list(scope, query),
    queryFn: () => api<Page<T>>(`${scope.api}${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useVm<T extends Vm = Vm>(scope: VmScope, id: string) {
  return useQuery({
    queryKey: vmKeys.detail(scope, id),
    queryFn: async () => (await api<{ vm: T }>(vmUrl(scope, id))).vm,
  })
}

/** Everything under the scope's root is stale after a change. */
export function useInvalidateVms(scope: VmScope) {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: scope.key })
}

/** Start, shut down, stop or reboot. `done: false`: Proxmox was still at it when the server stopped waiting. */
export function useVmPower<T extends Vm = Vm>(scope: VmScope, id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateVms(scope)
  return useMutation({
    mutationFn: (action: PowerAction) =>
      api<{ vm: T; done: boolean }>(`${vmUrl(scope, id)}/power`, {
        method: "POST",
        body: { action },
      }),
    onSuccess: ({ vm }) => queryClient.setQueryData(vmKeys.detail(scope, id), vm),
    // A failed action may still have changed the VM's state.
    onSettled: () => invalidate(),
  })
}
