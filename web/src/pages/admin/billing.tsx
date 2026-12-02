import { PageHeader } from "@/components/layout/page-header"
import { StripeTest } from "@/features/admin/billing/stripe-test"

export default function AdminBillingPage() {
  return (
    <>
      <PageHeader title="Billing" description="Payments through Stripe." />
      <StripeTest />
    </>
  )
}
