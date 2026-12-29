# Fit Core Frontend

Next.js client for Fit Core.

## Requirements

- Node.js 20+
- npm 10+
- Backend API running on `http://localhost:8080` for real API mode
- AI server is reached through the backend in normal local development

## Environment

Create `.env.local` in this directory when running against local services:

```env
NEXT_PUBLIC_BASE_URL=http://localhost:8080
NEXT_PUBLIC_API_URL=http://localhost:8080
NEXT_PUBLIC_API_MODE=api
```

Useful optional values:

```env
# Dev-only direct Gemini route. Do not use for production builds.
NEXT_PUBLIC_AI_ROUTE=direct
NEXT_PUBLIC_GEMINI_API_KEY=your-dev-key
```

## Accounts and verification

- Start at `/login`. New members check both required agreements and use Kakao, Google or Naver. Existing accounts choose 로그인. A missing agreement opens `/onboarding` before records are shown. Keep the text versions in `app/terms/version.ts` synchronized with the backend agreement API.
- The first visit after the account reset clears obsolete Fit Core credentials, exercise drafts and account caches. The cutover marker prevents a later visit or a second tab from clearing a new session. The old demo flag cannot restore test access.
- `/my` shows linked providers. To add one, authenticate with the other provider and confirm in the same tab. Reauthenticate if the server requests it. Unlinking cannot remove the current or final sign-in, or the owner's protected login.
- Enable `NEXT_PUBLIC_TRAINER_ENABLED=true` with the matching backend. `/my?tab=settings` shows links from the signed-in role. The service owner grants or removes trainer and admin roles in `/admin/accounts` after checking the target and confirming the change. The server verifies every privileged operation.
- `/trainer/members` manages optional coaching relationships. `/privacy/trainer` controls voluntary sharing and AI quality participation. AI use is independent of membership approval and subject to server limits shown in `/ai-budget`.

## Install

```bash
npm install
```

## Build

```bash
npm run build
```

The build runs `next build` and then `scripts/check-prod-bundle.js` to make sure demo/dev strings are not shipped in the production bundle.

## Run Locally

```bash
npm run dev
```

Default URL:

```text
http://localhost:3000
```

## Verification

Run these before opening a PR:

```bash
npm run lint
npm run test
npm run build
```

## Main Scripts

```bash
npm run dev      # start Next.js dev server
npm run lint     # run ESLint
npm run test     # run Vitest tests
npm run build    # production build
npm run start    # serve a completed production build
```

## Project Notes

- UI routes live under `app/`.
- API clients live under `lib/api/`.
- Mock Service Worker handlers live under `mocks/`.
- Public API golden examples live under `docs/ops/golden-examples/`.
- Routine request assembly is owned by `utils/requestAssembler.ts`.

## Common Issues

- If API calls fail in local dev, confirm `NEXT_PUBLIC_BASE_URL` points to the backend port.
- If production build fails during `postbuild`, inspect the reported bundle string and remove dev/demo-only references from production-reachable code.
- If dependencies are stale, delete `node_modules` and run `npm install` again.
