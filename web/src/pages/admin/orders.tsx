import { PageHeader } from "@/components/layout/page-header"
import { ADMIN_ORDER_COLUMNS } from "@/features/admin/billing/order-columns"
import type { AdminOrder } from "@/features/admin/billing/records-api"
import { OrdersTable } from "@/features/orders/orders-table"
import { adminOrderScope } from "@/features/orders/scope"

export default function AdminOrdersPage() {
  return (
    <>
      <PageHeader title="Orders" description="Machines bought in the store, from checkout to a running VM." />
      <OrdersTable<AdminOrder> scope={adminOrderScope} columns={ADMIN_ORDER_COLUMNS} />
    </>
  )
}
