import { PageHeader } from "@/components/layout/page-header"
import { ImagesTable } from "@/features/admin/catalog/images-table"
import { ProductsTable } from "@/features/admin/catalog/products-table"
import { VmTabs } from "@/features/vms/vm-page"

/** What the store sells: packages and add-ons (Stripe products) and the operating systems to put on them. */
export default function AdminCatalogPage() {
  return (
    <>
      <PageHeader title="Catalog" description="What the store sells. Packages and add-ons are kept on Stripe; edits made there come back here." />
      <VmTabs
        tabs={[
          { value: "packages", label: "Packages", content: <ProductsTable kind="package" /> },
          { value: "addons", label: "Add-ons", content: <ProductsTable kind="addon" /> },
          { value: "images", label: "Operating systems", content: <ImagesTable /> },
        ]}
      />
    </>
  )
}
