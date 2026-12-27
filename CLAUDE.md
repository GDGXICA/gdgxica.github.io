# CLAUDE.md

Guidance for coding agents working in this repository. Setup and commands are in [README.md](README.md); contribution rules in [CONTRIBUTING.md](.github/CONTRIBUTING.md).

This repository is public. Never write credentials, personal data, production settings or known security gaps in code, docs, commits or pull requests.

## What this is

The GDG ICA site (gdgica.com): an Astro 7 static build (no SSR), Tailwind CSS 4, and React 19 only for interactive islands. All UI and content is in Spanish. An admin panel at `/admin/*` and the live event tools (check-in, credentials, mural, minigames) use Firebase Auth, Firestore, Storage and an Express API on Cloud Functions.

## Where things live

- `src/pages/` — file-based routes. Event slugs come from the JSON file names in the data repo.
- `src/loaders/` + `src/content.config.ts` — collections built from [`GDGXICA/gdg-ica-data`](https://github.com/GDGXICA/gdg-ica-data) at build time. Set `GDG_DATA_LOCAL_PATH` to read a local clone instead of the CDN.
- `src/components/` — `.astro` for static content; `react/` for islands, with the panel in `react/admin/`.
- `src/styles/` — `night.css` is the public theme and `admin.css` the panel theme, documented in [docs/diseno-panel.md](docs/diseno-panel.md).
- `src/lib/` — Firebase client, auth, API wrapper, permissions. `@/` maps to `src/`.
- `functions/src/` — `index.ts` (routes), `handlers/`, `services/`, `triggers/` (scheduled and queued jobs), `schemas/` (Zod).
- `firestore.rules`, `storage.rules` — tested in `tests/rules/`.
- `docs/` — operational runbooks, in Spanish.

## Rules that are easy to break

- **Content is written to the data repo, not here.** Every GitHub write goes through `functions/src/services/publish.ts` or the existing handlers, and publishing triggers a site rebuild. The data repo is public too: a draft is unpublished, not secret.
- **Routes check permissions, never roles.** `functions/src/auth/permissions.ts` is the authority. `src/lib/permissions.ts`, `firestore.rules` and `storage.rules` mirror parts of it, so change them together; `permissions.test.ts` fails if they drift. Hiding something in the UI protects nothing.
- **`users/{uid}` is never client-writable.** Accounts, roles and grants change only through the API.
- **Every write operation is audited.** Add new actions to `functions/src/utils/auditActions.ts`, and keep attendee personal data out of audit entries.
- **Post bodies are markdown, never raw HTML.** The source check exists twice (`functions/src/utils/markdown.ts` and `src/lib/markdown.ts`); keep both in sync and never bypass the check on the rendered HTML.
- **Attendee data has a retention period.** Read [docs/retencion-de-datos.md](docs/retencion-de-datos.md) before storing a new personal field or image.
- **Certificates are queued.** Endpoints only enqueue; `triggers/drainCertificateEmails.ts` sends. Keep ids deterministic so a retry never sends twice.

## Before opening a PR

- Run `pnpm lint`, `pnpm test`, `pnpm test:functions` and `pnpm build`. Run `pnpm test:rules` after touching rules or permissions (needs Java; set `FIRESTORE_EMULATOR_PORT` and start the emulator on that port if 8080 is taken).
- No `!important`, no `console.log` in production code, no new dependencies without discussing them first.
- Branch off `main` (`feature/…`, `fix/…`, `docs/…`, `chore/…`) and use Conventional Commits. Merging to `main` deploys to production.
