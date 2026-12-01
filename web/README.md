# virtman web

The React front end: Vite, React 19, Tailwind CSS v4, shadcn/ui (Base UI),
React Router and TanStack Query.

## Running it

```bash
bun run start:dev   # the API, on :3000 (from the repo root)
bun run web:dev     # this app, on http://localhost:5173 (forwards /api to :3000)
```

In production, `bun run build:all` builds both, and Nest serves `web/dist`
from the same origin as the API, so the session cookie needs no CORS setup.

## Theming

Every colour, the corner radius and the fonts are CSS variables in
[`src/styles/theme.css`](src/styles/theme.css): `:root` is the light theme and
`.dark` the dark one. Change a value there and the whole UI follows.
Components only use semantic utilities (`bg-primary`, `text-muted-foreground`,
`bg-signal`), never raw colours.

- `--primary`, `--accent`, `--destructive`, ...: shadcn's standard roles.
- `--signal`, `--online`, `--offline`: status lamps (amber, green, grey).
- `--panel*`: the rack illustration beside the sign-in form.
- `--font-body`, `--font-display`, `--font-code`, `--display-stretch`: type.

To add another theme, define a class (e.g. `.theme-ocean { --primary: ...; }`)
and put it on `<html>`. New variables need a matching line in the
`@theme inline` block of `src/index.css` to become Tailwind utilities.

## Structure

```
src/
  components/
    ui/          shadcn components (add more: bunx --bun shadcn@latest add <name>)
    form/        TextField, EmailField, PasswordField, FormAlert, SubmitButton, useSchemaForm
    feedback/    error boundaries (AsyncBoundary, RouteError), loading and error screens
    layout/      AppLayout, AuthLayout, PageHeader
  features/      one folder per area: auth, account, machines
  pages/         one file per route, loaded on first visit
  lib/           API client, query client, formatting
  router.tsx     routes and their error boundaries
```

Error handling, outermost first: the root route's `errorElement`; each page's
`errorElement` (the page fails, the header and navigation keep working);
`AsyncBoundary` around each section that loads data (the section shows an
error with Retry, the rest of the page stays). A 401 from any request means
the session ended, and the route guard sends the user to sign in.
