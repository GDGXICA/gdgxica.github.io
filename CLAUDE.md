# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Pre-commit hooks run automatically via Husky + lint-staged (ESLint + Prettier on staged files).

## Architecture

**Astro 7 static site** (default `output: "static"` — no adapter, so there are no SSR routes) for the GDG ICA community (Spanish-language content). TailwindCSS 4 for styling, React 19 only for interactive islands.

### Routing & Pages

File-based routing under `src/pages/`:

- `/` — Homepage
- `/events` — Events listing
- `/events/[slug]` — Dynamic event detail pages (slug = JSON filename without extension)
- `/foro` — Forum listing (community posts)
- `/foro/[slug]` — Post detail, markdown rendered at build time
- `/team`, `/about`, `/sponsors`, `/volunteers`, `/gallery` — Static pages
- `*.json.ts` endpoints — API routes returning collection data

### Data Layer

All content is sourced from the external repo [`GDGXICA/gdg-ica-data`](https://github.com/GDGXICA/gdg-ica-data) via custom Astro Content Loaders that fetch from `raw.githubusercontent.com` at build time. Schemas are defined with Zod in `src/content.config.ts`.

**Loaders** (`src/loaders/`):

- `fetch-gdg-data.ts` — Base fetch utility with caching + helpers (stripDomain, formatSpanishDate, expandCategory, etc.)
- `transform-events.ts` — Fetches events + resolves `speaker_ids` into embedded speaker objects
- `transform-team.ts` — Splits `about/team.json` into `organizers` and `members` collections by `type` field
- `transform-sponsors.ts` — Transforms `about/partners.json` into sponsors schema
- `transform-gallery.ts` — Transforms gallery with derived `type` from `tag`
- `transform-volunteers.ts` — Loads volunteers (graceful fallback to `[]` if not yet available)
- `transform-posts.ts` — Forum posts. The only loader shaped as an object rather than an array-returning function: it needs the context's `renderMarkdown` to turn each body into HTML at build time, so no markdown parser ships to the browser. Drops drafts, tolerates a data repo with no `posts/` folder yet, and refuses to publish a body carrying raw HTML (see below)

**Collections**: `events`, `posts`, `gallery`, `members`, `organizers`, `sponsors`, `volunteers`.

**Events** are the most complex: each has speakers (resolved from speaker refs), sponsors, schedule (flat array or `TrackSessions` for multi-track), location, status, category, tags, and registration link.

### Component Pattern

- **`.astro` components** — Used for all static/SSR content (no JS sent to browser). Located in `src/components/`.
- **`.jsx/.tsx` React components** — Only for client-side interactivity (`src/components/react/`). Public: `Gallery.jsx`, `SharedButton.jsx`. Admin panel: `src/components/react/admin/`.
- **Path alias:** `@/` maps to `src/`

### Key Design Details

- Google brand colors defined as CSS variables in `src/styles/global.css`: blue `#2463eb`, red `#ef4444`, yellow `#ebb308`, green `#16a34a`
- `container` utility class provides the standard max-width wrapper
- Event slugs are derived from JSON filenames (e.g., `devfest-2025.json` → `/events/devfest-2025`)
- Images stored in `public/` subdirectories (`events/`, `speakers/`, `sponsors/`, `team/`, `gallery/`) — referenced as absolute paths

### Admin Panel

Protected admin UI at `/admin/*` using React islands (`client:load`). Firebase Auth (Google Sign-In) with **permission-based** access control.

**Permissions model** — `functions/src/auth/permissions.ts` is the single authority; `src/lib/permissions.ts` mirrors it for the UI, and `functions/src/auth/permissions.test.ts` fails if the two drift.

- **Permissions**, not role levels, gate every route: `requirePermission("events:write")` in `functions/src/middleware/auth.ts`. There is no role hierarchy — a ranking cannot express "check-in for this one event".
- **Roles** are named bundles of permissions: `member` (no panel access, the default for anyone who signs in), `contributor` (external people; proposes content for review), `volunteer` (per-event operations), `organizer`, `admin`.
- **Per-event scope**: a bundle's `perEvent` permissions only apply inside events where the user is listed in `events/{slug}/staff/{uid}` with an unexpired assignment. The staff lookup is only paid when it can change the answer.
- **Per-user overrides**: `users/{uid}.grants` (additive, each with a `scope` and optional `expiresAt`) and `.revocations` (subtractive). Effective = `bundle(role) ∪ active grants − revocations`, and empty when `status === "suspended"`.
- Enforced in three layers: the API middleware, `firestore.rules` / `storage.rules` (`canOnEvent()`, `canReadCredentials()`), and the UI (`can()` from `useAuth()`). The UI layer is cosmetic — hiding a button protects nothing.
- **The rules layer evaluates a subset of the model, on purpose.** Check-in writes and the roster, credential and mural subscriptions talk to Firestore and Storage directly, so `roster:read`, `checkin:operate`, `credentials:read` and `mural:moderate` are enforced there too — see `RULES_ENFORCED_PERMISSIONS` in `functions/src/auth/permissions.ts`. The rules repeat each role's list by hand in `roleHasGlobal` / `roleHasPerEvent` (in both `firestore.rules` and `storage.rules`); `functions/src/auth/permissions.test.ts` parses them and fails if they drift from `ROLE_BUNDLES`. The rules honour role, suspension, `revocations` and staff-assignment expiry, but **not** `grants`: rules cannot iterate a list of maps, so a grant with `expiresAt` is not expressible without denormalising effective permissions onto the user doc. Granting one of those permissions opens the API but not the rules, and the panel stays empty — per-event access is what `events/{slug}/staff/{uid}` is for. `GrantEditor` warns about this at the point of granting.
- **Operate vs manage.** Running something on the day and configuring it are separate permissions, so a volunteer can be given the first without the second: `minigames:operate` (start, close, reopen, advance, spin, draw, words) vs `minigames:manage` (attach, delete, back to `scheduled`); `mural:moderate` (approve or reject pending photos) vs `mural:manage` (take published photos down, settings and limits, block uploaders); `roster:read` (the check-in list) vs `credentials:read` (DNI, survey and photos of the credentials). The panel hides the manage controls (`can(...)` is global, and manage permissions are never per-event), and the API enforces them. Splitting a permission must never widen access: `functions/scripts/migrate-split-permissions.cjs` carries existing revocations over to the new permissions, and must run with `--apply` before the deploy that introduces them.
- `users/{uid}` is never client-writable, not even to create it: accounts are created only by `POST /api/auth/register`, which takes uid, email, name and photo from the verified token. `GET /api/users` identifies each account by its document id, never by the stored `uid`.

**Architecture:** Static HTML shells + React islands → Cloud Functions API (`/api/*` via Hosting rewrite) → GitHub API writes to `gdg-ica-data` → triggers site rebuild.

**Cloud Functions** (`functions/`):

- Express API with auth middleware (token verification + role checking)
- GitHub service for reading/writing files in `gdg-ica-data`
- Handlers: auth, events, team, speakers, sponsors, stats, users, rebuild
- Audit logging on all write operations to Firestore

**Firebase client** (`src/lib/`):

- `firebase.ts` — SDK init for project `appgdgica`
- `auth.ts` — Google Sign-In, token management
- `api.ts` — fetch wrapper with automatic ID token

**Admin pages:** `/admin` (dashboard), `/admin/events`, `/admin/team`, `/admin/speakers`, `/admin/posts` (forum), `/admin/sponsors`, `/admin/stats`, `/admin/users`, `/admin/roles` (read-only permission matrix), `/admin/audit` (audit log viewer), `/admin/certificates` (pick an event; `?slug=` is that event's certificates) and `/admin/certificates/manual` (extraordinary cases, typed in or from a CSV)

**Testing the rules:** `pnpm test:rules` boots the Firestore emulator on port 8080. If another checkout of this project is already running one, set `FIRESTORE_EMULATOR_PORT` (and optionally `FIRESTORE_EMULATOR_HOST_ADDR`) and point the emulator at the same port — `tests/rules/setup.ts` reads both — so two worktrees can run their suites concurrently.

**Content proposals:** external `contributor`s draft events, speakers and forum posts in the `proposals` collection at `/admin/proposals`; reviewers with `proposals:review` approve, request changes, or reject, then publish as a separate explicit step (accepting content and writing it to the public data repo are different decisions). `POST /api/proposals/:id/publish` re-validates the payload against the same Zod schema used on submit — days may pass between the two — refuses ids that would overwrite existing content, and runs under the publisher's identity, never the proposer's. The GitHub writes live in `functions/src/services/publish.ts`, shared with `handlers/events.ts` and `handlers/speakers.ts` so the two paths into the data repo cannot drift.

**Forum (`/foro`):** posts live in the data repo like every other public content — `posts/index.json` (summaries, no bodies) plus `posts/{slug}.json` (the full post, body included). Written through `POST/PUT/DELETE /api/posts` (`posts:write`, `posts:delete`), whose GitHub writes live in `functions/src/services/publish.ts` alongside the event and speaker ones, so the direct path and the proposal path cannot drift. `status: "draft"` keeps a post out of the site — the loader filters it — but the data repo is public, so a draft is "unpublished", never "secret". Saving a draft skips the site rebuild; publishing or unpublishing triggers one.

**Post images** go to Cloud Storage, not the data repo: `POST /api/posts/images` takes a base64 data URL, verifies the magic bytes (JPEG/PNG/WebP — the declared MIME is never believed), and stores it under a server-chosen UUID at `posts/images/{uuid}.{ext}` with a Firebase download token, returning the public URL. `storage.rules` denies both read and write on that path on purpose: writes come from the Admin SDK and reads from the token URL, and both bypass rules. The editor downscales anything over 450 KB before uploading (`prepareImage.ts`).

**Markdown is markdown, not HTML — and the check runs on the OUTPUT.** Verified by hand: Astro's renderer passes raw HTML straight through, and the site's CSP allows inline scripts, so a `<script>` in a body would execute on gdgica.com; the panel's preview injects the same content with `dangerouslySetInnerHTML` inside the reviewer's own admin session. Two layers, and the distinction matters:

1. **Source text** (`functions/src/utils/markdown.ts`, mirrored in `src/lib/markdown.ts`, parity test in `src/lib/__tests__/markdown.test.ts`). Runs in `postSchema` at write time — the one gate both write paths cross — and gives the author an actionable error. It rejects raw tags, HTML comments and executable link schemes while leaving code fences alone, since code samples are the point. It is **not** a guarantee: approximating CommonMark's block rules with regexes is writing a parser, and an approximate parser diverges from the real one. The PR review found six inputs that crossed it clean and rendered to `<script>` or `href="javascript:"` in both renderers (an indented line continuing a paragraph, the same inside a list item, fake fences that swallowed the rest of the document, and `javascript:` destinations via reference definition, autolink or angle brackets). They live in the test file as a permanent corpus.
2. **Rendered HTML** (`findRenderedIssue`). This is the guarantee, and it runs wherever that HTML exists: the site loader (Astro's output) and the panel preview (marked's output). Allowlist of tags and attributes, plus scheme validation on `href`/`src` after decoding entities and stripping control characters — which is what catches the encoded `&#106;avascript:` that no source-level check can see. A post that fails is skipped with a loud build error rather than silently sanitized.

The source check is deliberately biased toward _few false positives_ now that the output check is authoritative: anchoring executable schemes to link-destination positions is what stops it rejecting the sentence "Y en JavaScript:", which a build against a sample post caught it doing.

**Per-event staff:** `PUT/DELETE /api/events/:slug/staff/:uid` (requires `users:role:write` — assigning someone to an event grants permissions, so it weighs the same as a role change) manage `events/{slug}/staff/{uid}`, editable from `/admin/events/staff?slug=…`. Assignment is refused for roles whose bundle has no `perEvent` permissions, since the document would grant nothing while appearing to. Each assignment also says **what** the person can do there: the admin picks capabilities (`STAFF_CAPABILITIES` in `functions/src/auth/permissions.ts`: `checkin` = `roster:read` + `checkin:operate`, `minigames`, `mural`, `credentials`), and the doc stores the permissions they expand to (`permissions: [...]`), because that is what `firestore.rules` / `storage.rules` can check with `perm in staff.data.permissions` on the same `get()`. A doc with no list (made before capabilities) grants the frozen `LEGACY_STAFF_PERMISSIONS` — never the current bundle, so growing the volunteer bundle (as when it gained `mural:moderate`) widens nobody; the rules mirror it in `legacyStaffHas()`, also checked by the parity test. `functions/scripts/migrate-staff-permissions.cjs` optionally writes that list onto old docs. The API (`effectivePermissions` with `staffPermissions`), the rules and the panel (`useMyAssignments`: dashboard rows, live-event tabs, the page guard and `EventPicker`) all evaluate the assignment of the event at hand. Expired assignments stay in the collection but stop granting, and are shown as such. `GET /api/me/events` returns the caller's own active assignments — a volunteer has no global permissions, so without it their panel would look empty.

**Photo retention:** the two kinds of attendee photos follow opposite rules. Approved **mural** photos are public and kept with no deadline, as the event's memory. **Credential** photos and cards are not kept: `functions/src/triggers/purgeCredentialImages.ts` runs daily and deletes them 89 days after the event ends (or after the upload, if that came later), one day inside the 90 the privacy policy promises. It walks what is actually in Storage, never deletes when the event's end cannot be read, and records each event in `audit_log` (`credential.images_purge`). Registration data follows the 12-month promise in `functions/src/triggers/purgeRegistrationData.ts`: 364 days after the event it deletes the credential documents and clears every copy of the DNI in the roster (search tokens included), leaving attendance untouched. Records created more than 60 days after the event usually mean the event date is wrong, so they are reported and kept until they are a year old themselves. Age comes from Firestore's own `createTime`, which re-imports do not refresh. See `docs/retencion-de-datos.md`.

**Certificates:** three kinds (`attendee`, `volunteer`, `speaker`), each with its own static template in `functions/assets/certificates/` (regenerated by `functions/scripts/certificates/build-templates.mjs`). The name and the paragraph are drawn on top at runtime by `services/certificatePdf.ts`, and both sides read `certificateLayout.json`. Sending is a **queue**:

- **Endpoints** (`handlers/eventCertificates.ts`, `certificates:send`) only decide who gets what. They write `certificates/{id}`, a server-only collection, and flip documents to `queued`.
- **Drain** (`triggers/drainCertificateEmails.ts`) sends them. It is a Cloud Tasks function the API kicks when an organizer sends, so one drain runs at a time, plus a five-minute schedule for retries and leftovers.
- **Budget:** it shares the daily budget `credential_email_budget/{day}` with credential emails (350 on Gmail, 90 on Resend).
- **Attendees** are never taken from the client. Each roster id is re-read and must carry a check-in, either `checkedIn === true` from our panel or `bevyCheckinAt` from the Bevy import. The drain checks again before sending and cancels anyone whose check-in was undone.
- **Ids are deterministic**, so a double click or a retried request never sends twice:
  - attendee: a hash of slug and roster ticket;
  - volunteer and speaker: a hash of slug, kind and email;
  - manual: a hash of the form's `submissionId`.
- **Panel:** per event, attendees appear only with a check-in, volunteers and speakers are registered by hand or CSV, and nothing leaves until someone presses send. The panel polls `?since=` while anything is queued. The panel's `EMAIL_RE` (`src/lib/email.ts`) is zod's own pattern, pinned by `functions/src/schemas/emailParity.test.ts`, so a row the panel accepts is never rejected by the API.
- **Event data** for the certificate (`events/{slug}/certificateMeta/settings`, times stored as `HH:mm`) is derived once from the event JSON and must be saved by the organizer before anything is sent. Manual certificates carry their own copy.

**Onboarding:** two ways in, both in `functions/src/handlers/access.ts`. A signed-in `member` submits a request at `/admin/solicitar` (doc id = their uid, so requests cannot pile up); reviewers with `access:review` approve or reject at `/admin/access`, and the granted role may differ from the one requested. Alternatively a reviewer sends an invitation: a 32-byte token is emailed, and only its SHA-256 hash is stored, so the `invitations` collection cannot be used to redeem anything. Redemption at `/admin/invitacion` requires the redeemer's verified email to match the invitee — without that check a forwarded link would hand over the role. Both paths refuse to grant beyond the actor's own permissions, and the failure message for a bad redemption is deliberately identical across "wrong token", "expired", "revoked" and "not yours" so the endpoint cannot be used to probe other people's invitations.

**Access-control admin:** role, status and per-user grants are changed only through `PATCH /api/users/:uid/role`, `PATCH /api/users/:uid/status` and `PUT /api/users/:uid/grants`. All three require a written reason (stored in `audit_log`) and enforce two guards in `functions/src/handlers/users.ts`: no-escalation (you cannot assign, remove or grant beyond your own permissions) and last-admin (the final active admin cannot be demoted or suspended). `GET /api/audit` is paginated by document cursor and accepts at most one filter at a time — each filter has its own composite index in `firestore.indexes.json`.

**Firestore collections:** `users` (role, status, grants, revocations), `audit_log` (write history), `events/{slug}/staff` (per-event assignments)

### Deployment

GitHub Actions (`.github/workflows/deploy.yml`) builds on push to `main` and deploys to Firebase Hosting + Cloud Functions + Firestore rules using `FIREBASE_TOKEN` secret. Also triggers on `repository_dispatch` (`data-updated` event) so pushes to `gdg-ica-data` can trigger a site rebuild.

## Contribution Rules

- Branch naming: `feature/AmazingFeature`, `fix/BugName`, etc.
- Commit format: `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`
- No direct commits to `main`; PRs require ≥1 approval
- Discuss new dependencies before adding them
- No `!important` in CSS; use Tailwind utilities
- No `console.log` in production code
