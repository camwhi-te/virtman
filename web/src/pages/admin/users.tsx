import { PageHeader } from "@/components/layout/page-header"
import { UsersTable } from "@/features/admin/users/users-table"

export default function AdminUsersPage() {
  return (
    <>
      <PageHeader title="Users" description="Every account, what it can access, and where it's signed in." />
      <UsersTable />
    </>
  )
}
