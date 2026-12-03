import { PageHeader } from "@/components/layout/page-header"
import { PaymentsTable } from "@/features/admin/billing/records"

export default function AdminPaymentsPage() {
  return (
    <>
      <PageHeader title="Payments" description="Every charge on Stripe, with refunds." />
      <PaymentsTable />
    </>
  )
}
