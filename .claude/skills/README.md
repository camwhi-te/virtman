# Project skills

Claude Code loads each `*/SKILL.md` here automatically when a task matches its description.

## NestJS (backend)

Installed with `npx @nestjs/skills add --agent claude`. Re-run that command to update them.
`nestjs`, `nestjs-auth`, `nestjs-data`, `nestjs-feature`, `nestjs-production`, `nestjs-testing`.

## Dashboard UI and infrastructure

These were vendored from upstream on 2026-12-01 and reviewed before install. To update one, re-copy its folder from the source at a newer commit and review the diff.

| Skill | Purpose | Source (commit) | License |
|---|---|---|---|
| `ui-ux-pro-max` | Searchable design data: styles, palettes, font pairings, UX/a11y rules, chart guidance. Generates a persisted design system (`design-system/<slug>/MASTER.md`). Needs **Python 3**. | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) `.claude/skills/ui-ux-pro-max` (1edeab8) | MIT |
| `frontend-design` | Aesthetic direction; avoids generic, templated-looking UI. | [anthropics/skills](https://github.com/anthropics/skills) `skills/frontend-design` (e4bb5d9) | Apache-2.0 |
| `web-design-guidelines` | Audits UI code against Vercel's Web Interface Guidelines (a11y, forms, focus, motion). | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) `skills/web-design-guidelines` (5a37a63) | MIT |
| `vercel-react-best-practices` | React/Next.js performance rules (re-renders, data fetching, bundle size). | vercel-labs/agent-skills `skills/react-best-practices` (5a37a63) | MIT |
| `vercel-composition-patterns` | React component API design (compound components, avoiding boolean props, React 19). | vercel-labs/agent-skills `skills/composition-patterns` (5a37a63) | MIT |
| `shadcn` | shadcn/ui CLI, components, theming, registries. `evals/` and `agents/` removed. | [shadcn/ui](https://github.com/shadcn-ui/ui) `skills/shadcn` (c1ead5c) | MIT |
| `webapp-testing` | Drives the running dashboard with Playwright for screenshots, console logs and UI checks. Needs **Python 3 + `playwright`**. | anthropics/skills `skills/webapp-testing` (e4bb5d9) | Apache-2.0 |
| `virtualization` | libvirt/QEMU/KVM (`virsh`, domain XML), Proxmox, cloud-init, storage, backups. | [iuliandita/skills](https://github.com/iuliandita/skills) `skills/virtualization` (08994a7) | MIT |
| `docker` | Docker/Podman/Compose: networking, volumes, hardening, alternative runtimes. | iuliandita/skills `skills/docker` (08994a7) | MIT |

The React and shadcn skills assume a React + shadcn/ui frontend. If the dashboard uses another stack, delete them.
