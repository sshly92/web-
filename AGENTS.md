# AGENTS.md

## Project
MockMate: AI mock-interview platform (course project). `server/` = Fastify 5 + TS run directly by Node (type stripping, no build step), PostgreSQL 16 with Drizzle ORM. `web/` = Angular 22 (zoneless, standalone, Signal Forms).

## Commands
- Backend dev: configure `DATABASE_URL` in `server/.env`, then run `npm run db:migrate` and `npm run dev` from `server/` (port 3000, Mock AI unless `AI_API_KEY` is set).
- Backend checks: configure a dedicated `TEST_DATABASE_URL` with `CREATEDB` permission, then run `npm run typecheck` and `npm test` from `server/`.
- Frontend dev: `cd web && npm start` (port 4200, proxies `/api` via `proxy.conf.json`)
- Frontend checks: `cd web && npx ng build && npx ng test --watch=false`

## Conventions
- Server TS must be erasable-only (no enums / parameter properties); local imports use `.ts` extensions.
- Errors: throw `AppError` / `errors.*` from `server/src/errors.ts`; the global handler renders `{ error: { code, message, details, requestId } }`.
- AI output is untrusted: validate with `evaluationSchema` before persisting.
- Interview flow decisions (follow-up / next / closing) live in `server/src/interview/state.ts`, never in the client.
- Signal Forms: don't put `maxlength`/`min`/`max`/`name` attributes on `[formField]` inputs (NG8022); declare them as schema validators.
- Design tokens are in `web/src/styles.css` (paper / ink / highlighter `--mark` / follow-up violet `--probe`). Interviewer text uses `--serif`.
- Shell is Windows PowerShell 5: avoid `&&`; PowerShell `Set-Content` writes a BOM.

## Development records

- Follow the implementation roadmap in `docs/开发记录/00-实施路线图.md`. Keep the roadmap's Markdown deliverables in `docs/开发记录/`. After completing each numbered step, save a separate record there and update the roadmap entry with the status. Capture actual changes, verification commands and results, and any outstanding external checks in the record.
