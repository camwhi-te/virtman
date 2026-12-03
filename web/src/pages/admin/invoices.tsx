import { PageHeader } from "@/components/layout/page-header"
import { InvoicesTable } from "@/features/admin/billing/records"

export default function AdminInvoicesPage() {
  return (
    <>
      <PageHeader title="Invoices" description="Every invoice on Stripe: open them, download them, or void what's still open." />
      <InvoicesTable />
    </>
  )
}
