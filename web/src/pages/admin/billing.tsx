import { PageHeader } from "@/components/layout/page-header"
import { StripeTest } from "@/features/admin/billing/stripe-test"
import { SyncStatusCard } from "@/features/admin/billing/sync-status"

export default function AdminBillingPage() {
  return (
    <>
      <PageHeader title="Billing" description="Payments through Stripe: the connection, and how up to date virtman's copy is." />
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <StripeTest />
        <SyncStatusCard />
      </div>
    </>
  )
}
