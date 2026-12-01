import { PageHeader } from "@/components/layout/page-header"
import { ProfileCard } from "@/features/account/profile-card"
import { SessionsCard } from "@/features/account/sessions-card"

export default function AccountPage() {
  return (
    <>
      <PageHeader title="Account" description="Your sign-in details and active sessions." />
      <div className="grid max-w-3xl gap-6">
        <ProfileCard />
        <SessionsCard />
      </div>
    </>
  )
}
