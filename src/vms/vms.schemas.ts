import { z } from 'zod';
import { listQuerySchema } from '../common/list-query.js';
import { hostIdSchema } from '../hosts/hosts.schemas.js';
import { ipv4Schema } from '../hosts/network/network.schemas.js';
import { formatIpv4, parseCidr } from '../hosts/network/ipv4.js';
import { userIdSchema } from '../users/users.schemas.js';

/*
 * Values that end up inside Proxmox option strings (`net0: virtio,bridge=…`)
 * are restricted to characters with no `,` or `=`, so they can't add options.
 */

export const vmIdSchema = z.uuid();

/** Proxmox's own limits: 100 to 999,999,999. */
export const vmidSchema = z.coerce.number().int().min(100, 'VMIDs start at 100').max(999_999_999);

/** Proxmox requires a DNS name: letters, digits, `-` and `.`. */
export const vmNameSchema = z
  .string()
  .trim()
  .min(1, 'Give the VM a name')
  .max(63)
  .regex(
    /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/,
    'Use letters, digits, - and . (a DNS name), starting and ending with a letter or digit',
  );

export const storageIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/, 'Not a Proxmox storage ID');

export const bridgeSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/, 'Not a bridge name, e.g. vmbr0');

/** A volume ID in an ISO store: `local:iso/debian-13.iso`. */
export const isoSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9._-]*:iso\/[^,=\s]+\.(iso|img)$/i, 'Not an ISO volume, e.g. local:iso/debian.iso')
  .nullable();

export const OSTYPES = ['l26', 'l24', 'win11', 'win10', 'win8', 'win7', 'wvista', 'w2k8', 'w2k3', 'w2k', 'wxp', 'solaris', 'other'] as const;

/** A static address in CIDR form: `203.0.113.10/28`. */
const cidrSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const cidr = parseCidr(v);
    if (!cidr) {
      ctx.addIssue({ code: 'custom', message: 'Give the address with its prefix, e.g. 203.0.113.10/28' });
      return z.NEVER;
    }
    return `${formatIpv4(cidr.address)}/${cidr.prefix}`;
  });

const descriptionSchema = z
  .string()
  .max(8000)
  .transform((v) => v.trim() || null)
  .nullable();

export const IP_MODES = ['none', 'dhcp', 'static'] as const;

/** The cloud-init address of net0: none (no cloud-init), DHCP, or a static address and gateway. */
const ipFields = {
  ipMode: z.enum(IP_MODES),
  ipv4: cidrSchema.nullable().optional(),
  gateway: ipv4Schema.nullable().optional(),
};

function staticNeedsAddress(body: { ipMode?: string; ipv4?: string | null }, ctx: z.RefinementCtx) {
  if (body.ipMode === 'static' && !body.ipv4) {
    ctx.addIssue({ code: 'custom', path: ['ipv4'], message: 'Give the static address, e.g. 203.0.113.10/28' });
  }
}

export const createVmSchema = z
  .object({
    hostId: hostIdSchema,
    /** The user it's made for: every VM virtman creates belongs to someone. */
    ownerId: userIdSchema,
    /** Absent: the cluster's next free VMID. */
    vmid: vmidSchema.optional(),
    name: vmNameSchema,
    cores: z.number().int().min(1).max(256).default(1),
    sockets: z.number().int().min(1).max(4).default(1),
    memoryMib: z.number().int().min(64, 'At least 64 MiB').max(4 * 1024 * 1024).default(1024),
    diskGib: z.number().int().min(1, 'At least 1 GiB').max(64 * 1024).default(16),
    storage: storageIdSchema,
    bridge: bridgeSchema,
    vlan: z.number().int().min(1).max(4094).nullable().default(null),
    iso: isoSchema.default(null),
    ostype: z.enum(OSTYPES).default('l26'),
    /** Hardware virtualisation. Off runs the VM in (slow) software emulation, for nodes without KVM. */
    kvm: z.boolean().default(true),
    onboot: z.boolean().default(false),
    agent: z.boolean().default(true),
    ipMode: ipFields.ipMode.default('none'),
    ipv4: ipFields.ipv4,
    gateway: ipFields.gateway,
    description: descriptionSchema.optional(),
    /** Start it once it's made. */
    start: z.boolean().default(false),
  })
  .strict()
  .superRefine(staticNeedsAddress);
export type CreateVm = z.infer<typeof createVmSchema>;

export const updateVmSchema = z
  .object({
    name: vmNameSchema.optional(),
    cores: z.number().int().min(1).max(256).optional(),
    sockets: z.number().int().min(1).max(4).optional(),
    memoryMib: z.number().int().min(64, 'At least 64 MiB').max(4 * 1024 * 1024).optional(),
    /** The boot disk's size. It can only grow. */
    diskGib: z.number().int().min(1).max(64 * 1024).optional(),
    bridge: bridgeSchema.optional(),
    vlan: z.number().int().min(1).max(4094).nullable().optional(),
    /** null ejects the CD. */
    iso: isoSchema.optional(),
    ostype: z.enum(OSTYPES).optional(),
    kvm: z.boolean().optional(),
    onboot: z.boolean().optional(),
    agent: z.boolean().optional(),
    ipMode: ipFields.ipMode.optional(),
    ipv4: ipFields.ipv4,
    gateway: ipFields.gateway,
    description: descriptionSchema.optional(),
  })
  .strict()
  .superRefine(staticNeedsAddress)
  .refine((body) => Object.values(body).some((v) => v !== undefined), { message: 'Nothing to change' });
export type UpdateVm = z.infer<typeof updateVmSchema>;

export const POWER_ACTIONS = ['start', 'shutdown', 'stop', 'reboot'] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];
export const powerSchema = z.object({ action: z.enum(POWER_ACTIONS) }).strict();

export const VM_STATUS_FILTERS = ['running', 'stopped', 'other'] as const;

/** The admin list: every VM. `ownerId=none` is the VMs nobody has been given. */
export const vmListQuerySchema = listQuerySchema(['name', 'vmid', 'status', 'memoryMib', 'host', 'owner', 'updatedAt'], {
  sort: 'name',
  order: 'asc',
}).extend({
  hostId: hostIdSchema.optional(),
  ownerId: z.union([userIdSchema, z.literal('none')]).optional(),
  status: z.enum(VM_STATUS_FILTERS).optional(),
});
export type VmListQuery = z.infer<typeof vmListQuerySchema>;

/** The client area's list: the caller's own VMs, with nothing about hosts or owners to sort or filter by. */
export const ownedVmListQuerySchema = listQuerySchema(['name', 'vmid', 'status', 'memoryMib', 'updatedAt'], {
  sort: 'name',
  order: 'asc',
}).extend({
  status: z.enum(VM_STATUS_FILTERS).optional(),
});
export type OwnedVmListQuery = z.infer<typeof ownedVmListQuerySchema>;

/** Gives a VM to a user, or takes it away (null). */
export const assignOwnerSchema = z.object({ ownerId: userIdSchema.nullable() }).strict();
export type AssignOwner = z.infer<typeof assignOwnerSchema>;

/** Sync one host, or every enabled host when absent. */
export const syncSchema = z.object({ hostId: hostIdSchema.optional() }).strict();

/** `?range=1h|24h|7d|30d` for a VM's metrics (default 1h). */
export const metricsQuerySchema = z.object({
  range: z.enum(['1h', '24h', '7d', '30d']).default('1h'),
});
export type MetricsQuery = z.infer<typeof metricsQuerySchema>;
