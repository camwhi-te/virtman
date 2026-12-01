import { useCallback, useMemo } from "react"
import { useSearchParams } from "react-router"

/** The envelope every paginated API list returns (src/common/list-query.ts). */
export interface Page<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export type SortOrder = "asc" | "desc"

export const PAGE_SIZES = [10, 25, 50, 100] as const

export interface ListParams<S extends string, F extends string> {
  page: number
  pageSize: number
  sort: S
  order: SortOrder
  search: string
  filters: Record<F, string | undefined>
}

interface ListConfig<S extends string, F extends string> {
  sorts: readonly S[]
  defaultSort: S
  defaultOrder: SortOrder
  filters?: readonly F[]
  defaultPageSize?: number
  /** Keeps two lists on one page apart in the URL ("log." → ?log.page=2). */
  prefix?: string
}

/**
 * A table's page, sort, search and filters, kept in the URL: a view can be
 * linked to, and survives reloads and back/forward. Values that aren't valid
 * for the list fall back to the defaults. Changing anything but the page goes
 * back to page 1.
 */
export function useListParams<S extends string, F extends string = never>(config: ListConfig<S, F>) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { sorts, defaultSort, defaultOrder, filters = [] as readonly F[], defaultPageSize = 25, prefix = "" } = config
  const key = useCallback((name: string) => `${prefix}${name}`, [prefix])

  const params = useMemo((): ListParams<S, F> => {
    const get = (name: string) => searchParams.get(key(name)) ?? undefined
    const page = Number(get("page"))
    const pageSize = Number(get("pageSize"))
    const sort = get("sort") as S | undefined
    const order = get("order")
    return {
      page: Number.isInteger(page) && page > 0 ? page : 1,
      pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : defaultPageSize,
      sort: sort && sorts.includes(sort) ? sort : defaultSort,
      order: order === "asc" || order === "desc" ? order : defaultOrder,
      search: get("search") ?? "",
      filters: Object.fromEntries(filters.map((f) => [f, get(f)])) as Record<F, string | undefined>,
    }
  }, [searchParams, key, sorts, defaultSort, defaultOrder, filters, defaultPageSize])

  const update = useCallback(
    (changes: Record<string, string | number | undefined>, { keepPage = false, replace = false } = {}) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [name, value] of Object.entries(changes)) {
            if (value === undefined || value === "") next.delete(key(name))
            else next.set(key(name), String(value))
          }
          if (!keepPage) next.delete(key("page"))
          return next
        },
        { replace }
      )
    },
    [setSearchParams, key]
  )

  return {
    params,
    setPage: (page: number) => update({ page: page > 1 ? page : undefined }, { keepPage: true }),
    setPageSize: (pageSize: number) => update({ pageSize }),
    /** A header click: a new column sorts ascending, the same column flips. */
    toggleSort: (sort: S) =>
      update({ sort, order: params.sort === sort && params.order === "asc" ? "desc" : "asc" }),
    // Typing replaces the history entry instead of adding one per keystroke.
    setSearch: (search: string) => update({ search: search.trim() || undefined }, { replace: true }),
    setFilter: (name: F, value: string | undefined) => update({ [name]: value }),
    clear: () => update({ search: undefined, ...Object.fromEntries(filters.map((f) => [f, undefined])) }),
    /** Whether a search or a filter narrows the list. */
    narrowed: !!params.search || Object.values(params.filters).some(Boolean),
  }
}

/** The query string for the API, from the params. */
export function listQuery<S extends string, F extends string>(params: ListParams<S, F>) {
  return {
    page: params.page,
    pageSize: params.pageSize,
    sort: params.sort,
    order: params.order,
    search: params.search || undefined,
    ...params.filters,
  }
}
