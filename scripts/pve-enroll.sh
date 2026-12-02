#!/usr/bin/env bash
#
# virtman: enrol this Proxmox VE node.
#
# Run as root on the node. It sets up API access for virtman and prints
# everything virtman needs as JSON, to upload or paste at Admin > Hosts > Add
# host (or `bun run cli host:add --from <file>`):
#
#   1. a user for virtman (default virtman@pve, token-only, no password),
#      given a role on / (default PVEAdmin);
#   2. an API token for it (privilege separation off, so it has the user's role);
#   3. the SHA-256 fingerprint of the certificate the API serves on :8006,
#      so virtman can pin it (Proxmox's own certificate is self-signed);
#   4. a test call with the new token.
#
#   bash pve-enroll.sh --tag prod --output virtman-$(hostname -s).json
#
# The JSON contains the token secret: move it to virtman and delete it.

set -euo pipefail

FORMAT="virtman-host/1"
USER_ID="virtman@pve"
TOKEN_NAME="virtman"
ROLE="PVEAdmin"
NAME="$(hostname -s)"
URL=""
NOTES=""
OUTPUT=""
ROTATE=0
TAGS=()

usage() {
  cat <<EOF
Usage: bash pve-enroll.sh [options]

Creates API access for virtman on this Proxmox VE node and prints it as JSON.

Options:
  --user <user@realm>   The user virtman signs in as (default: $USER_ID).
                        Created if it's in the pve realm and missing.
  --token <name>        The API token's name (default: $TOKEN_NAME)
  --role <role>         The role the user gets on / (default: $ROLE).
                        PVEAuditor gives read-only access.
  --name <name>         What virtman calls this host (default: $NAME)
  --url <address>       How virtman reaches the API, e.g. pve1.example.com:8006
                        (default: this node's IP on its default route, port 8006)
  --tag <tag>           A tag for the host; repeat for several
  --notes <text>        Notes for the host
  --rotate              Replace the token if it already exists (the old secret stops working)
  -o, --output <file>   Write the JSON to a file (mode 600) instead of stdout
  -h, --help            Show this help
EOF
}

die() { echo "pve-enroll: $*" >&2; exit 1; }
say() { echo "$*" >&2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user) USER_ID="${2:?--user needs a value}"; shift 2 ;;
    --token) TOKEN_NAME="${2:?--token needs a value}"; shift 2 ;;
    --role) ROLE="${2:?--role needs a value}"; shift 2 ;;
    --name) NAME="${2:?--name needs a value}"; shift 2 ;;
    --url) URL="${2:?--url needs a value}"; shift 2 ;;
    --tag) TAGS+=("${2:?--tag needs a value}"); shift 2 ;;
    --notes) NOTES="${2:?--notes needs a value}"; shift 2 ;;
    --rotate) ROTATE=1; shift ;;
    -o|--output) OUTPUT="${2:?--output needs a value}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "run as root (it creates a user and a token with pveum)"
command -v pveum >/dev/null || die "pveum not found: run this on a Proxmox VE node"
command -v pvesh >/dev/null || die "pvesh not found: run this on a Proxmox VE node"
command -v openssl >/dev/null || die "openssl not found"
[[ "$USER_ID" =~ ^[^@!:[:space:]]+@[A-Za-z][A-Za-z0-9._-]*$ ]] || die "--user must look like name@realm"
[[ "$TOKEN_NAME" =~ ^[A-Za-z][A-Za-z0-9._-]*$ ]] || die "--token must start with a letter: letters, digits, . _ -"
for tag in "${TAGS[@]}"; do
  [[ "${tag,,}" =~ ^[a-z0-9][a-z0-9._-]{0,63}$ ]] || die "bad tag '$tag': letters, digits, . _ -, starting with a letter or digit"
done

NODE="$(hostname)"
PVE_VERSION="$(pveversion 2>/dev/null | cut -d/ -f2 || true)"

# ------------------------------------------------------------------ address
if [[ -z "$URL" ]]; then
  IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
  [[ -n "$IP" ]] || IP="$(hostname --ip-address | awk '{print $1}')"
  [[ -n "$IP" ]] || die "couldn't work out this node's address: pass --url"
  URL="https://$IP:8006"
fi
[[ "$URL" == *://* ]] || URL="https://$URL"

# -------------------------------------------------------------- certificate
# What pveproxy actually serves: its custom certificate if it has one, else pve-ssl.pem.
FINGERPRINT="$(openssl s_client -connect 127.0.0.1:8006 -servername "$NODE" </dev/null 2>/dev/null \
  | openssl x509 -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 || true)"
if [[ -z "$FINGERPRINT" ]]; then
  CERT=/etc/pve/local/pveproxy-ssl.pem
  [[ -f "$CERT" ]] || CERT=/etc/pve/local/pve-ssl.pem
  [[ -f "$CERT" ]] || die "pveproxy isn't answering on :8006 and no certificate was found in /etc/pve/local"
  FINGERPRINT="$(openssl x509 -in "$CERT" -noout -fingerprint -sha256 | cut -d= -f2)"
fi
[[ "$FINGERPRINT" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || die "couldn't read the certificate's fingerprint (got '$FINGERPRINT')"

# --------------------------------------------------------------------- user
if pvesh get "/access/users/$USER_ID" >/dev/null 2>&1; then
  say "User $USER_ID exists."
elif [[ "$USER_ID" == *@pve ]]; then
  pveum user add "$USER_ID" --comment "virtman API access (token only)" >/dev/null
  say "Created user $USER_ID."
else
  die "user $USER_ID doesn't exist, and only @pve users are created automatically: create it first"
fi
pveum acl modify / --users "$USER_ID" --roles "$ROLE" >/dev/null
say "Gave $USER_ID the $ROLE role on /."

# -------------------------------------------------------------------- token
if pvesh get "/access/users/$USER_ID/token/$TOKEN_NAME" >/dev/null 2>&1; then
  [[ $ROTATE -eq 1 ]] || die "token $USER_ID!$TOKEN_NAME already exists: pass --rotate to replace it, or --token <another name>"
  pveum user token remove "$USER_ID" "$TOKEN_NAME" >/dev/null
  say "Removed the old token $USER_ID!$TOKEN_NAME."
fi
TOKEN_JSON="$(pveum user token add "$USER_ID" "$TOKEN_NAME" --privsep 0 \
  --comment "virtman, $(date -u +%Y-%m-%d)" --output-format json)"
TOKEN_ID="$USER_ID!$TOKEN_NAME"
TOKEN_SECRET="$(printf '%s' "$TOKEN_JSON" | perl -MJSON::PP -0777 -ne 'print decode_json($_)->{value}')"
[[ -n "$TOKEN_SECRET" ]] || die "pveum didn't return a token secret"
say "Created token $TOKEN_ID."

# --------------------------------------------------------------------- test
if command -v curl >/dev/null; then
  if curl -fsSk -m 10 -H "Authorization: PVEAPIToken=$TOKEN_ID=$TOKEN_SECRET" \
    https://127.0.0.1:8006/api2/json/version >/dev/null; then
    say "The token works."
  else
    say "Warning: the token didn't work against https://127.0.0.1:8006 (is pveproxy running?)."
  fi
fi

# --------------------------------------------------------------------- JSON
# Built with Perl's core JSON::PP, so every value is escaped properly.
JSON="$(
  FORMAT="$FORMAT" NAME="$NAME" URL="$URL" TOKEN_ID="$TOKEN_ID" TOKEN_SECRET="$TOKEN_SECRET" \
  FINGERPRINT="$FINGERPRINT" NOTES="$NOTES" NODE="$NODE" PVE_VERSION="$PVE_VERSION" \
  TAGS="$(printf '%s\n' "${TAGS[@]+"${TAGS[@]}"}")" \
  perl -MJSON::PP -MPOSIX=strftime -e '
    my @tags = grep { length } map { lc } split /\n/, $ENV{TAGS};
    print JSON::PP->new->canonical->pretty->encode({
      format      => $ENV{FORMAT},
      name        => $ENV{NAME},
      url         => $ENV{URL},
      tokenId     => $ENV{TOKEN_ID},
      tokenSecret => $ENV{TOKEN_SECRET},
      fingerprint => $ENV{FINGERPRINT},
      tags        => \@tags,
      notes       => length $ENV{NOTES} ? $ENV{NOTES} : undef,
      node        => $ENV{NODE},
      pveVersion  => length $ENV{PVE_VERSION} ? $ENV{PVE_VERSION} : undef,
      generatedAt => strftime("%Y-%m-%dT%H:%M:%SZ", gmtime),
    });
  '
)"

if [[ -n "$OUTPUT" ]]; then
  (umask 077 && printf '%s' "$JSON" > "$OUTPUT")
  say "Wrote $OUTPUT. It contains the token secret: upload it to virtman, then delete it."
else
  printf '%s' "$JSON"
  say "Paste the JSON above into virtman (Admin > Hosts > Add host > Import). It contains the token secret."
fi
