import { cn } from "@/lib/utils"

/** Three rack units, the top one powered: the virtman mark. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("size-6 shrink-0", className)}
    >
      <rect x="2" y="3" width="20" height="5" rx="1" className="fill-primary" />
      <rect x="2" y="9.5" width="20" height="5" rx="1" className="fill-primary/55" />
      <rect x="2" y="16" width="20" height="5" rx="1" className="fill-primary/30" />
      <circle cx="18.5" cy="5.5" r="1.2" className="fill-signal" />
    </svg>
  )
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <BrandMark />
      <span translate="no" className="font-heading text-lg font-semibold tracking-tight [font-stretch:var(--display-stretch)]">
        virtman
      </span>
    </span>
  )
}
