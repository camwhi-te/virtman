import { z } from "zod"

// Mirrors src/hosts/hosts.schemas.ts on the server, which also normalises the URL and fingerprint.

export const TAG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/

export const normalizeTag = (raw: string) => raw.trim().toLowerCase()

const TOKEN_ID = /^[^\s@!:]+@[A-Za-z][A-Za-z0-9._-]*![A-Za-z][A-Za-z0-9._-]*$/

const isFingerprint = (v: string) =>
  !v || /^[0-9A-F]{64}$/i.test(v.replace(/[:\s]/g, ""))

/** The host form's text fields. The secret is required when adding, optional (keep) when editing. */
export function hostFormSchema({
  secretRequired,
}: {
  secretRequired: boolean
}) {
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, "Give the host a name.")
      .max(100, "Use at most 100 characters."),
    url: z
      .string()
      .trim()
      .min(1, "Enter the API address, like pve1.example.com:8006.")
      .refine(
        (v) => !/^http:\/\//i.test(v),
        "Proxmox serves its API over https://."
      ),
    tokenId: z
      .string()
      .trim()
      .regex(
        TOKEN_ID,
        "A token ID looks like user@realm!tokenname, for example root@pam!virtman."
      ),
    tokenSecret: secretRequired
      ? z
          .string()
          .trim()
          .min(
            1,
            "Enter the token secret Proxmox showed when the token was made."
          )
      : z.string().trim(),
    fingerprint: z
      .string()
      .trim()
      .refine(
        isFingerprint,
        "A SHA-256 fingerprint is 64 hex digits (AA:BB:…)."
      ),
    notes: z.string().max(2000, "Use at most 2000 characters."),
  })
}

export type HostFormValues = z.infer<ReturnType<typeof hostFormSchema>>

/** The `format` scripts/pve-enroll.sh writes (src/hosts/hosts.schemas.ts). */
export const ENROLMENT_FORMAT = "virtman-host/1"

/**
 * An enrolment file from scripts/pve-enroll.sh, loosely: it only fills the
 * form, whose own checks (and the server's) apply when it's submitted.
 */
export const enrolmentSchema = z.object({
  format: z.literal(ENROLMENT_FORMAT, {
    error: `This isn't a virtman enrolment file: it should have "format": "${ENROLMENT_FORMAT}".`,
  }),
  name: z.string({ error: "The file has no name." }),
  url: z.string({ error: "The file has no url." }),
  tokenId: z.string({ error: "The file has no tokenId." }),
  tokenSecret: z.string({ error: "The file has no tokenSecret." }),
  fingerprint: z.string().nullish(),
  tags: z.array(z.string()).nullish(),
  notes: z.string().nullish(),
  node: z.string().nullish(),
  pveVersion: z.string().nullish(),
  generatedAt: z.string().nullish(),
})

export type Enrolment = z.infer<typeof enrolmentSchema>
