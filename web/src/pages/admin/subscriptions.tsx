import { PageHeader } from "@/components/layout/page-header"
import { SubscriptionsTable } from "@/features/admin/billing/records"

export default function AdminSubscriptionsPage() {
  return (
    <>
      <PageHeader title="Subscriptions" description="Every subscription on Stripe, the store's and any made on the dashboard." />
      <SubscriptionsTable />
    </>
  )
}
