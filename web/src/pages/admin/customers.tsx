import { PageHeader } from "@/components/layout/page-header"
import { CustomersTable } from "@/features/admin/billing/records"

export default function AdminCustomersPage() {
  return (
    <>
      <PageHeader title="Customers" description="Stripe's customers, and the virtman users they belong to." />
      <CustomersTable />
    </>
  )
}
