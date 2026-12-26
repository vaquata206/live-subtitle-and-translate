# apps/web

Next.js 16 App Router: landing, user dashboard `/app`, workspace administration `/app/admin/roles`, viewer `/m/[slug]`, REST `/api`.

## Mandatory web rules

- **Source of truth**: follow [web architecture](../../docs/web-architecture.md) for every web screen/task. Apply repo `AGENTS.md`, this closest nested file, and the web architecture together; never replace or weaken a rule from another source.
- **Baseline UI**: `/app` is mandatory visual and interaction baseline. Reuse its shell, topbar, content padding, heading typography, colors, border/radius/shadow tokens, loading, dialog and toast patterns. Do not create page-specific header or layout chrome that differs from `/app`.
- **Server vs client**: keep data access, `@lst/db` and secrets in route handlers, server actions or server components. Never import `@lst/db` or server-only modules from a `"use client"` file.
- **Route responsibilities**: `page.tsx` is a thin route entry; `loading.tsx` belongs beside the route it loads; UI coordination belongs in `_components`; browser state/effects/mutations belong in `_hooks`; pure formatting/filtering/modeling belongs in `_lib/*-model.ts`; browser HTTP belongs in `_lib/*-api.ts`.
- **API responsibilities**: `src/app/api/**/route.ts` owns authentication, entitlements/permissions, zod input validation, database transactions and audit. Never move server authorization or trust-boundary validation into a browser component/hook.
- **Read flow**: component/hook calls an `_lib/*-api.ts` function or equivalent existing API client, not raw `fetch` scattered through JSX. Loading, previous data, empty, denied and error states must remain explicit and not shift existing rows.
- **Write flow**: component submits input to a hook; hook calls the API client and owns loading/error/success state; route handler validates and changes data atomically; hook refreshes or applies the returned result and shows feedback.
- **Mutation feedback**: every create/update/delete/assign action shows loading on the control and affected row, prevents duplicate submission, uses a confirmation dialog for destructive operations, and reports success/error with the shared Sonner component from `@lst/ui/components/sonner`. Toast duration is exactly 3.5 seconds; it uses Sonner close, enter/leave animation and `prefers-reduced-motion`. Do not implement a custom toast UI or timer.
- **No browser native dialogs**: do not use `window.alert`, `window.confirm`, native `<dialog>` or native prompt for application feedback; use `Dialog`/`AlertDialog` from `@lst/ui/components`.
- **Component limits**: split a component/hook that mixes page layout, fetch/mutation logic, multiple dialogs and list rendering. As a practical limit, a route coordinator beyond roughly 300 lines must be split; this is mandatory when it mixes unrelated responsibilities.
- **UI primitives**: build reusable UI in `packages/ui` with shadcn/ui conventions and Tailwind v4 tokens. Do not add one-off colors, inline styles or CSS-in-JS in route components. CSS Modules belong beside the component/route that uses them.
- **Entitlements**: every route handler, server action or page exposing a plan feature calls `requireFeature` / `requireQuota` with resolved entitlements and has a denied-path test. UI only displays entitlements (lock icon + "Nâng cấp").
- **Validation**: validate REST bodies, query strings, params and server action arguments with zod schemas from `@lst/protocol`.
- **User-facing copy**: Vietnamese for UI copy, English for code/comments/commits. Once next-intl is configured, remove hard-coded UI strings.
- **Accessibility**: WCAG 2.2 AA; keyboard reachable; visible focus; labelled inputs; polite/assertive live regions; `prefers-reduced-motion`; run the a11y Storybook addon/axe for changed UI.
- **Performance**: prefer Server Components; add `"use client"` only for browser interaction; avoid large client dependencies and unnecessary client state.
- **Privacy**: never log or expose transcripts, minutes, emails, tokens or secrets. Log ids and counts only.
- **Tests**: Playwright in `apps/web/e2e/*.spec.ts` uses synthetic data only. Vitest in `apps/web/tests/**/*.test.ts` covers changed behavior and denied paths. Verify UI at desktop/mobile widths and keyboard/axe flow.
- **Definition of Done**: run `corepack pnpm --filter @lst/web lint typecheck test`; also run relevant UI package checks when changing `packages/ui`. Never report success unless these checks were run and passed or state the exact unavailable check.
