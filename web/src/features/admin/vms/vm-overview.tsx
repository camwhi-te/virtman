import { Link } from "react-router"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { toast } from "@/components/ui/toast"
import {
  VmHardwareCard,
  VmOverviewGrid,
  VmRecordCard,
  VmRuntimeCard,
} from "@/features/vms/vm-overview"
import { useUpdateVm, type AdminVm, type VmChanges } from "./api"
import { VmForm, type VmFormValues } from "./vm-form"
import { VmOwnerCard } from "./vm-owner"

const PENDING_LABELS: Record<string, string> = {
  cores: "cores",
  sockets: "sockets",
  memory: "memory",
  kvm: "KVM",
  ostype: "guest OS",
  agent: "guest agent",
}

/** The shared overview cards, with the admin area's settings form, owner and host. */
export function VmOverview({ vm }: { vm: AdminVm }) {
  return (
    <VmOverviewGrid
      // Keyed by updatedAt: a saved change (or one a sync found) resets the form.
      main={<SettingsCard key={vm.updatedAt} vm={vm} />}
    >
      <VmOwnerCard vm={vm} />
      <VmRuntimeCard vm={vm} />
      <VmHardwareCard vm={vm} />
      <VmRecordCard
        vm={vm}
        rows={[
          [
            "Host",
            <Link key="h" to={`/admin/hosts/${vm.hostId}?tab=vms`} className="underline-offset-4 hover:underline">
              {vm.hostName}
            </Link>,
          ],
        ]}
      />
    </VmOverviewGrid>
  )
}

/** Only what differs from the VM is sent. */
function changesFrom(vm: AdminVm, values: VmFormValues): VmChanges {
  const nic = vm.nics[0]
  const changes: VmChanges = {}
  if (values.name !== vm.name) changes.name = values.name
  if (values.cores !== vm.cores) changes.cores = values.cores
  if (values.sockets !== vm.sockets) changes.sockets = values.sockets
  if (values.memoryMib !== vm.memoryMib) changes.memoryMib = values.memoryMib
  if (values.diskGib * 1024 > vm.diskMib && values.diskGib !== Math.ceil(vm.diskMib / 1024)) changes.diskGib = values.diskGib
  if (values.ostype !== vm.ostype) changes.ostype = values.ostype
  if (values.kvm !== vm.kvm) changes.kvm = values.kvm
  if (values.onboot !== vm.onboot) changes.onboot = values.onboot
  if (values.agent !== vm.agent) changes.agent = values.agent
  if (values.iso !== vm.iso) changes.iso = values.iso
  if (values.description !== vm.description) changes.description = values.description ?? ""
  if (values.bridge !== nic?.bridge) changes.bridge = values.bridge
  if (values.vlan !== (nic?.vlan ?? null)) changes.vlan = values.vlan
  const ipMode = nic?.ipv4 ? "static" : nic?.dhcp ? "dhcp" : "none"
  if (
    values.ipMode !== ipMode ||
    (values.ipMode === "static" && (values.ipv4 !== nic?.ipv4 || values.gateway !== (nic?.gateway ?? null)))
  ) {
    changes.ipMode = values.ipMode
    if (values.ipMode === "static") {
      changes.ipv4 = values.ipv4
      changes.gateway = values.gateway
    }
  }
  return changes
}

function SettingsCard({ vm }: { vm: AdminVm }) {
  const update = useUpdateVm(vm.id)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>
          Saved to Proxmox. On a running VM, CPU and memory changes apply after it restarts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <VmForm
          vm={vm}
          pending={update.isPending}
          error={update.error}
          submitLabel="Save changes"
          onSubmit={(values) => {
            const changes = changesFrom(vm, values)
            if (!Object.keys(changes).length) {
              toast.add({ title: "Nothing to save", description: "No setting was changed." })
              return
            }
            update.mutate(changes, {
              onSuccess: ({ pending }) =>
                toast.add({
                  title: "Changes saved",
                  description: pending.length
                    ? `Some changes apply after ${vm.name} restarts: ${pending.map((k) => PENDING_LABELS[k] ?? k).join(", ")}.`
                    : vm.name,
                  type: pending.length ? "warning" : "success",
                }),
            })
          }}
        />
      </CardContent>
    </Card>
  )
}
