import { PackageOpenIcon } from "lucide-react"

import { PageHeader } from "@/components/layout/page-header"
import { SectionError } from "@/components/feedback/section-error"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { useCreateOrder, useStoreCatalog } from "@/features/store/api"
import { StoreForm } from "@/features/store/store-form"

/** The store: choose a machine and pay for it on Stripe; it's set up once paid. */
export default function OrderPage() {
  const catalog = useStoreCatalog()
  const create = useCreateOrder()
  const header = <PageHeader title="New machine" description="Choose a package and an operating system. It's ready a minute or two after you pay." />

  if (catalog.isPending) {
    return (
      <div role="status" aria-label="Loading packages…">
        {header}
        <Skeleton className="h-96" />
      </div>
    )
  }
  if (catalog.isError) {
    return (
      <>
        {header}
        <SectionError title="The packages couldn't be loaded" error={catalog.error} onRetry={() => void catalog.refetch()} />
      </>
    )
  }
  if (!catalog.data.packages.length || !catalog.data.images.length) {
    return (
      <>
        {header}
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageOpenIcon />
            </EmptyMedia>
            <EmptyTitle>Nothing for sale right now</EmptyTitle>
            <EmptyDescription>There are no packages available at the moment. Check back soon.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    )
  }
  return (
    <>
      {header}
      <StoreForm
        catalog={catalog.data}
        pending={create.isPending || create.isSuccess}
        error={create.error}
        // Off to Stripe Checkout; it sends the customer back to the order's page.
        onSubmit={(order) => create.mutate(order, { onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl) })}
      />
    </>
  )
}
