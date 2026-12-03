<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ bun install
```

## Compile and run the project

```bash
# development
$ bun run start

# watch mode
$ bun run start:dev

# production mode
$ bun run start:prod
```

## Run tests

```bash
# unit tests
$ bun run test

# e2e tests
$ bun run test:e2e

# test coverage
$ bun run test:cov
```

## Users and roles

There are two roles. `user` gets the client area (account, machines). `admin` also gets the admin area at `/admin`. Every API route is denied unless it declares `@Can()`, `@Can.Anyone()` or `@Public()` (`@nestjs/authorization`), and everything under `/api/admin` requires `AdminPolicy`.

Manage accounts from the CLI (same `.env` and database as the app):

```bash
$ bun run cli user:create                  # the first user (whenever no enabled admin exists) is an admin automatically
$ bun run cli user:list --role admin --sort email --order asc
$ bun run cli user:show bob@example.com    # details and active sessions
$ bun run cli user:update bob@example.com --admin | --no-admin | --disable | --enable | --email new@x.y | --password
$ bun run cli user:delete bob@example.com [--yes]
$ bun run cli --help
```

Nothing can leave the app without an enabled admin: demoting, disabling or deleting the last one is refused, in the CLI and the API alike. Every change goes to `log_users`, and ended sessions also go to `log_sessions`.

## Proxmox hosts

Admins manage the Proxmox VE nodes virtman talks to at `/admin/hosts` (API: `/api/admin/hosts`). A host is one node, reached through its API (`https://<node>:8006`) with an API token. Group hosts with tags.

- **Secrets.** Token secrets are encrypted at rest (AES-256-GCM) with `HOSTS_ENCRYPTION_KEY`, which is required: `openssl rand -base64 32`. They are write-only, so neither the API nor the CLI ever returns one. If the key changes, every secret has to be entered again.
- **Certificates.** A Proxmox node's own certificate is self-signed, so pin its SHA-256 fingerprint. A pinned host accepts that exact certificate and nothing else. An unpinned host must present a CA-trusted certificate for its hostname. virtman checks the certificate before it sends the token.
- **Connection checks.** Adding a host, or changing how it's reached (address, token, pin), checks the API first. If the check fails, nothing is saved unless you choose *Save anyway* (`force`). "Test connection" checks the saved settings again.
- **Removing** a host deletes only virtman's record and its tags. Nothing is sent to the node, and its API token stays valid there.
- **History.** Every change, secret replacement and connection test goes to `log_hosts`, including from the CLI. The history is kept after a host is removed.

**Enrolling a node.** The quickest way is [`scripts/pve-enroll.sh`](scripts/pve-enroll.sh). Run it as root on the node (it's also a download on the Add host page). It creates a `virtman@pve` user with an API token, gives the user `PVEAdmin` on `/` (change this with `--role`), reads the fingerprint of the certificate the API actually serves, checks the token works, and prints the host as JSON (`"format": "virtman-host/1"`). Upload or paste that JSON on the Add host page to fill in the form, or run `bun run cli host:add --from <file>`. The file contains the token secret, so delete it once the host is added. Running the script again won't replace an existing token unless you pass `--rotate`.

```bash
$ bash pve-enroll.sh --tag prod -o virtman.json           # on the node
$ bun run cli host:add --from virtman.json                 # or upload it at /admin/hosts/new
```

Or set things up by hand:

```bash
$ pveum user token add root@pam virtman --privsep 0       # on the node: make a token
$ bun run cli host:cert pve1.lan                           # see the certificate to pin
$ bun run cli host:add --name pve1 --url pve1.lan --token-id 'root@pam!virtman' --tag prod
                                                           # asks for the secret; offers to pin an untrusted certificate
$ bun run cli host:list --tag prod --health failing
$ bun run cli host:test pve1                               # exit code 1 if it fails
$ bun run cli host:update pve1 --secret | --fingerprint <sha256> | --unpin | --tag a --tag b | --disable
$ bun run cli host:delete pve1 [--yes]
```

### Host networks and IPs

A host's **Network** tab shows how its network is laid out, read from Proxmox: the node, its physical ports, and each bridge with its subnets and the guests plugged into it. Below that is every IPv4 address in those subnets and who is using it. virtman never changes the node's network; it only reads it.

- **Reading.** A scan reads the node's interfaces (`/nodes/{node}/network`) and each VM and container's config: its NICs, cloud-init `ipconfigN` and LXC `ip=`. For running guests it also reads the addresses they report, from the QEMU guest agent or the container's interfaces. The result is stored as a snapshot and refreshed with **Rescan** (`POST /api/admin/hosts/:id/network/scan`). The first visit scans automatically. Templates are skipped.
- **Subnets** come from the addresses on the node's interfaces. A routed block where the node has no address, such as a /28 on a bridge with no uplink, is worked out from its guests' addresses and gateways.
- **Statuses.** Each address is one of: network, broadcast, gateway, node, in use, conflict (two users), reserved, or free. The node acting as its guests' gateway isn't a conflict. Subnets larger than 4096 addresses list only the addresses that are in use, reserved or noted, but their counts are still exact. Addresses outside every subnet, and conflicts, are shown as warnings.
- **Reservations and notes** are virtman's own record (`host_ips`). A reserved address isn't counted as free. Changes are logged to `log_hosts` as `ip-updated`.

```bash
$ bun run cli host:network pve1 [--scan]                   # the layout as a tree (scans if never scanned)
$ bun run cli host:ips pve1 --subnet 203.0.113.0/28 --status free|used|reserved|conflict|noted [--search web]
$ bun run cli host:ip pve1 203.0.113.11 --reserve --note "customer 42"
$ bun run cli host:ip pve1 203.0.113.11 --release --note ""   # --note "" removes the note
```

## VMs

Admins manage QEMU VMs at `/admin/vms` (API: `/api/admin/vms`), and see each host's VMs on its **VMs** tab. Containers (LXC) aren't covered.

- **Mirror.** Proxmox is the source of truth. virtman keeps a copy of each host's VMs in `vms`, which lists and searches read. It's refreshed by a sync, and after every change virtman makes.
- **Syncing.** A background worker syncs every enabled host every `VMS_SYNC_INTERVAL_MINUTES` (default 5; `0` turns it off), so changes made outside virtman (in the Proxmox UI, or by the guest shutting itself down) show up. **Sync now** on the VMs page syncs every host, and on a host's VMs tab just that host. A host is also synced the first time its tab is opened. Syncs never overlap, a failed one keeps the last good copy, and each host's last sync and any error is kept in `vm_syncs`. Disabled hosts aren't synced, and their VMs can't be changed.
- **Changes** go to Proxmox first, then the mirror is refreshed from it: create (one disk, one NIC, an optional ISO and cloud-init address), edit, start / shut down / stop / reboot, and delete. Proxmox's refusals are shown as it words them (a taken VMID is a 409). On a running VM, CPU and memory changes apply after a restart, and the edit says which. Disks can only grow. Shut down and reboot need the guest to answer ACPI or the guest agent, so virtman waits 30 seconds and then reports that it's still in progress.
- **Deleting** destroys the VM and its disks on the node (`purge`). The VM must be stopped first, and its name has to be typed to confirm.
- **No KVM.** A node without hardware virtualisation (like a nested or WSL lab node) can't start VMs with KVM on. Turn off *Hardware virtualisation (KVM)* on the VM (`kvm=0`) to run it in much slower software emulation.
- **Owners.** Each VM belongs to a user (`vms.owner_id`), whose client area lists it. A new VM needs an owner. VMs found by a sync start out *Unassigned*: filter the VMs page by owner to find them. Change the owner on the VM's **Owner** card (`PUT /api/admin/vms/:id/owner` with `{ ownerId }`, or `null` to unassign). This changes only virtman's record, never Proxmox's, and syncs leave it alone. A user's page has a **VMs** tab. Deleting a user unassigns their VMs but keeps the VMs.
- **Client area.** Users see their own VMs under **Machines** (`/`, API: `/api/vms`) and can start, shut down, stop and reboot them. They can't edit or delete them. They don't see the host, the owner or the notes, and anyone else's VM is a 404. The admin and client pages are built from the same components (`web/src/features/vms/`).
- **History.** Everything goes to `log_vms`: virtman's own changes and power actions (including failed ones, with Proxmox's error, and `via: client` when an owner did it), owner changes (`assigned`), and what syncs find: `discovered`, `changed-externally` (with the differences), and `vanished`. It's kept after the VM is deleted.
- **Performance.** A VM's **Performance** tab (both areas, from the same component) charts CPU, memory, disk I/O and network over 1 hour, 24 hours, 7 days or 30 days. A background worker samples every running VM every `VM_METRICS_INTERVAL_SECONDS` (default 60; `0` turns it off), using one request per host (`/nodes/{node}/qemu`), into `log_vm_metrics`. Disk and network rates come from the difference between Proxmox's cumulative counters, so the first sample after a restart of virtman or the VM has none. Once an hour is over it's rolled up into `log_vm_metrics_hourly` (averages and peaks), which the 7- and 30-day charts read. Samples are kept `VM_METRICS_RAW_HOURS` (48) and rollups `VM_METRICS_HOURLY_DAYS` (90). While the tab is open it polls `GET …/vms/:id/metrics/live` every 5 seconds. That reads Proxmox directly, is cached for 3 seconds so many viewers make one call, isn't stored, and on the 1-hour chart extends the line past the last sample. History is `GET …/vms/:id/metrics?range=1h|24h|7d|30d`. The worker runs in the app process, so run one instance of the app or turn it off on all but one.

## Billing and the store

virtman sells VM packages through Stripe. Users order a machine at `/order`, pay on Stripe Checkout, and the VM is cloned from a template and started on a host chosen automatically. Set `STRIPE_SECRET_KEY` (use `sk_test_…` while developing) and the `BILLING_*` settings in `.env.example`.

- **Mirror.** Stripe is the source of truth for customers, subscriptions, invoices and payments. virtman keeps a copy in `billing_*` tables and reads lists and searches from it. A background worker polls Stripe's events every `BILLING_SYNC_INTERVAL_SECONDS` (default 30; `0` turns it off). It doesn't trust the event payloads: it re-reads each object an event mentions. Everything is re-read every `BILLING_RECONCILE_MINUTES` (60), on the first run, and whenever **Sync now** on Admin → Billing is pressed. No webhooks are needed.
- **Catalog.** Packages (CPU, memory, disk, IPv4 addresses) and add-ons (extra IPv4, disk, memory or CPU, with a unit size and a maximum quantity) are made in virtman under Admin → Catalog and pushed to Stripe as products and prices. Each product can have several billing periods. Edits made on Stripe's dashboard come back through the sync. Prices are archived, never deleted. Every line of a subscription bills on one period, so an add-on is offered only on periods it has a price for.
- **OS images.** An operating system is a Proxmox template VM with cloud-init, one per host that can sell it (Admin → Catalog → OS images). A new machine is a full clone of the host's template. It gets the order's CPU, memory and disk, the addresses reserved for it, the hostname, and the customer's SSH keys and/or password through cloud-init.
- **Placement and addresses.** Hosts sell addresses from **IP pools** (a host's Network tab): a CIDR, bridge, optional VLAN, and gateway. A host is chosen automatically when it has the image's template, enough free memory (the node's total minus what its VMs and pending orders are allocated), and enough free pool addresses. The host with the most free memory wins. The rule is `rankHosts` in `src/billing/provisioning/placement.service.ts`. The store checks there's room before taking money: if there isn't, it answers 409 *out of stock*. Addresses are reserved in `host_ips` (note `virtman order <id>`) and released if setup fails before a VM exists.
- **Orders** go `checkout → paid → provisioning → active`. A Checkout session lasts an hour; an unpaid order then becomes *expired*. Setup is retried up to 3 times, then the order is *failed*: retry it from its admin page. An order interrupted by a restart is marked failed at startup.
- **Non-payment.** When a subscription is `past_due` or `unpaid`, its VM is stopped and *suspended*: the owner can't start it. Paying restores it. A cancelled subscription suspends it too. After `BILLING_TERMINATE_AFTER_DAYS` (7) suspended, the VM is deleted and the order is *terminated*.
- **Client area.** **Billing** (`/billing`) lists the user's orders and opens Stripe's **Customer Portal** for invoices, receipts, payment methods and cancelling. virtman creates the portal's configuration on first use and finds it again by its metadata. An order's page (`/orders/:id`) follows it from payment to a ready machine.
- **Admin area.** Orders, Customers, Subscriptions (cancel now or at period end, resume), Invoices (hosted page, PDF, void) and Payments (refund all or part). Every action goes to Stripe first, and its answer is written to the mirror. A user's page has an **Orders** tab.
- **Concurrency.** Billing writes run in exclusive transactions (`src/database/exclusive.ts`). On MySQL these are `SELECT … FOR UPDATE` row locks, retried on deadlock. On SQLite they are an in-process queue. Stripe and Proxmox are never called inside a transaction. An order's state only moves forward, through conditional updates, so the worker and a returning customer can't both record a payment. Per-object locks (`KeyedMutex`) serialise Stripe writes, power actions and placement in the process. Like the other workers, this assumes **one instance** of the app.
- **History.** Everything goes to `log_billing`: orders, what the sync found changed, and admin and customer actions.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ bun install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ bun install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
