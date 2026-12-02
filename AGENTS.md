# AGENTS.md

## Project
MockMate: AI mock-interview platform (course project). `server/` = Fastify 5 + TS run directly by Node (type stripping, no build step). `web/` = Angular 22 (zoneless, standalone, Signal Forms).

## Commands
- Backend dev: `cd server && npm run dev` (port 3000, Mock AI unless `AI_API_KEY` set in `server/.env`)
- Backend checks: `cd server && npm run typecheck && npm test`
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
