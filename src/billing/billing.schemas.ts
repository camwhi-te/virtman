import { z } from 'zod';
import { listQuerySchema } from '../common/list-query.js';
import { hostIdSchema } from '../hosts/hosts.schemas.js';
import { ipv4Schema } from '../hosts/network/network.schemas.js';
import { userIdSchema } from '../users/users.schemas.js';
import { bridgeSchema, storageIdSchema, vmNameSchema, vmidSchema } from '../vms/vms.schemas.js';
import { ADDON_RESOURCES } from './catalog/billing-product.entity.js';
import { INTERVALS } from './catalog/billing-price.entity.js';
import { OS_FAMILIES } from './catalog/os-image.entity.js';
import { ORDER_STATUSES } from './orders/billing-order.entity.js';

/** Stripe ids: a prefix, `_`, then letters and digits. */
const stripeId = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{6,255}$`), `Not a Stripe ${prefix}_ id`);
export const productIdSchema = stripeId('prod');
export const priceIdSchema = stripeId('price');
export const customerIdSchema = stripeId('cus');
export const subscriptionIdSchema = stripeId('sub');
export const invoiceIdSchema = stripeId('in');
export const paymentIdSchema = stripeId('ch');
export const orderIdSchema = z.uuid();
export const imageIdSchema = z.uuid();

const name = z.string().trim().min(1, 'Give it a name').max(250);
const description = z
  .string()
  .max(5000)
  .transform((v) => v.trim() || null)
  .nullable();
const sortOrder = z.number().int().min(-1000).max(1000);

/** A new price: an amount in the smallest unit (pence) per `intervalCount` × `interval`. */
export const newPriceSchema = z
  .object({
    unitAmount: z.number().int().min(0).max(99_999_999),
    interval: z.enum(INTERVALS),
    intervalCount: z.number().int().min(1).max(36).default(1),
  })
  .strict()
  .refine((p) => p.interval !== 'year' || p.intervalCount <= 3, { message: 'Stripe allows at most 3 years', path: ['intervalCount'] });
export type NewPrice = z.infer<typeof newPriceSchema>;

const packageSpec = {
  cores: z.number().int().min(1).max(256),
  memoryMib: z.number().int().min(256).max(4 * 1024 * 1024),
  diskGib: z.number().int().min(1).max(64 * 1024),
  ipv4: z.number().int().min(1).max(64),
};

export const createPackageSchema = z
  .object({
    name,
    description: description.default(null),
    ...packageSpec,
    active: z.boolean().default(true),
    sortOrder: sortOrder.default(0),
    prices: z.array(newPriceSchema).min(1, 'Give it at least one price').max(8),
  })
  .strict();
export type CreatePackage = z.infer<typeof createPackageSchema>;

export const createAddonSchema = z
  .object({
    name,
    description: description.default(null),
    resource: z.enum(ADDON_RESOURCES),
    unitSize: z.number().int().min(1).max(1024 * 1024),
    maxQuantity: z.number().int().min(1).max(64),
    active: z.boolean().default(true),
    sortOrder: sortOrder.default(0),
    prices: z.array(newPriceSchema).min(1, 'Give it at least one price').max(8),
  })
  .strict();
export type CreateAddon = z.infer<typeof createAddonSchema>;

/** Any of a product's own fields; prices are added and archived separately. */
export const updateProductSchema = z
  .object({
    name: name.optional(),
    description: description.optional(),
    active: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
    cores: packageSpec.cores.optional(),
    memoryMib: packageSpec.memoryMib.optional(),
    diskGib: packageSpec.diskGib.optional(),
    ipv4: packageSpec.ipv4.optional(),
    unitSize: z.number().int().min(1).max(1024 * 1024).optional(),
    maxQuantity: z.number().int().min(1).max(64).optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Nothing to change' });
export type UpdateProduct = z.infer<typeof updateProductSchema>;

export const updatePriceSchema = z.object({ active: z.boolean() }).strict();

export const productListQuerySchema = z.object({
  kind: z.enum(['package', 'addon']).optional(),
});

// ------------------------------------------------------------------ OS images

const imageTemplate = z
  .object({
    hostId: hostIdSchema,
    vmid: vmidSchema,
    storage: storageIdSchema.nullable().default(null),
  })
  .strict();

const imageTemplates = z
  .array(imageTemplate)
  .max(256)
  .refine((ts) => new Set(ts.map((t) => t.hostId)).size === ts.length, { message: 'One template per host' });

export const createImageSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    family: z.enum(OS_FAMILIES),
    defaultUser: z
      .string()
      .trim()
      .regex(/^[a-z_][a-z0-9_-]{0,31}$/, 'A Unix user name, e.g. debian or root'),
    active: z.boolean().default(true),
    sortOrder: sortOrder.default(0),
    templates: imageTemplates.default([]),
  })
  .strict();
export type CreateImage = z.infer<typeof createImageSchema>;

export const updateImageSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    family: z.enum(OS_FAMILIES).optional(),
    defaultUser: createImageSchema.shape.defaultUser.optional(),
    active: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
    /** Replaces the whole set. */
    templates: imageTemplates.optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Nothing to change' });
export type UpdateImage = z.infer<typeof updateImageSchema>;

// --------------------------------------------------------------------- pools

export const ipPoolSchema = z
  .object({
    cidr: z.string().trim().max(18),
    bridge: bridgeSchema,
    vlan: z.number().int().min(1).max(4094).nullable().default(null),
    gateway: ipv4Schema,
    enabled: z.boolean().default(true),
  })
  .strict();
export type IpPoolInput = z.infer<typeof ipPoolSchema>;

// -------------------------------------------------------------------- orders

/** One OpenSSH public key per line. */
const sshKeys = z
  .string()
  .max(16_000)
  .transform((v) => v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
  .refine(
    (lines) => lines.every((l) => /^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) [A-Za-z0-9+/=]+( .{0,200})?$/.test(l)),
    { message: 'One OpenSSH public key per line (ssh-ed25519 AAAA… you@host)' },
  )
  .transform((lines) => (lines.length ? lines.join('\n') : null));

export const createOrderSchema = z
  .object({
    priceId: priceIdSchema,
    imageId: imageIdSchema,
    hostname: vmNameSchema,
    addons: z
      .array(z.object({ productId: productIdSchema, quantity: z.number().int().min(1).max(64) }).strict())
      .max(16)
      .default([])
      .refine((a) => new Set(a.map((x) => x.productId)).size === a.length, { message: 'Each add-on once' }),
    sshKeys: sshKeys.nullable().default(null),
    password: z
      .string()
      .min(12, 'At least 12 characters')
      .max(128)
      .refine((p) => !/[\s'"\\]/.test(p), { message: "No spaces, quotes or backslashes" })
      .nullable()
      .default(null),
  })
  .strict()
  .refine((o) => o.sshKeys || o.password, { message: 'Give an SSH key or a password to sign in with', path: ['sshKeys'] });
export type CreateOrder = z.infer<typeof createOrderSchema>;

export const orderListQuerySchema = listQuerySchema(['createdAt', 'status', 'hostname', 'amount'], { sort: 'createdAt', order: 'desc' }).extend({
  status: z.enum(ORDER_STATUSES).optional(),
  userId: userIdSchema.optional(),
});
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export const ownedOrderListQuerySchema = listQuerySchema(['createdAt', 'status', 'hostname', 'amount'], { sort: 'createdAt', order: 'desc' }).extend({
  status: z.enum(ORDER_STATUSES).optional(),
});
export type OwnedOrderListQuery = z.infer<typeof ownedOrderListQuerySchema>;

// ------------------------------------------------------------------- records

export const customerListQuerySchema = listQuerySchema(['createdAt', 'email', 'name', 'balance'], { sort: 'createdAt', order: 'desc' }).extend({
  linked: z.enum(['yes', 'no']).optional(),
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export const SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused'] as const;
export const subscriptionListQuerySchema = listQuerySchema(['createdAt', 'status', 'amount', 'currentPeriodEnd'], { sort: 'createdAt', order: 'desc' }).extend({
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  customerId: customerIdSchema.optional(),
});
export type SubscriptionListQuery = z.infer<typeof subscriptionListQuerySchema>;

export const INVOICE_STATUSES = ['draft', 'open', 'paid', 'uncollectible', 'void'] as const;
export const invoiceListQuerySchema = listQuerySchema(['createdAt', 'status', 'total', 'number'], { sort: 'createdAt', order: 'desc' }).extend({
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: customerIdSchema.optional(),
  subscriptionId: subscriptionIdSchema.optional(),
});
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;

export const PAYMENT_STATUSES = ['succeeded', 'pending', 'failed'] as const;
export const paymentListQuerySchema = listQuerySchema(['createdAt', 'status', 'amount'], { sort: 'createdAt', order: 'desc' }).extend({
  status: z.enum([...PAYMENT_STATUSES, 'refunded']).optional(),
  customerId: customerIdSchema.optional(),
  invoiceId: invoiceIdSchema.optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

export const cancelSubscriptionSchema = z.object({ when: z.enum(['now', 'period_end']) }).strict();
export type CancelSubscription = z.infer<typeof cancelSubscriptionSchema>;

/** Absent amount: the rest of what was paid. */
export const refundSchema = z.object({ amount: z.number().int().min(1).optional() }).strict();
export type Refund = z.infer<typeof refundSchema>;
