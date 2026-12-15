# Cairn Ledger (FundHub)

Multi-tier, append-only ledger platform for **Personal**, **Group**, and **Organization** funds across Web, PWA, and Android (Capacitor).

## Tech Stack

- **Frontend:** React 19, TypeScript 7 (`strict`), Vite 8, Tailwind CSS 4, `lucide-react`, `motion`
- **Backend / Sync:** Firebase Authentication, Cloud Firestore (with IndexedDB offline cache & queue), Google Drive (`drive.file`) receipt & JSON backup
- **Serverless API (Vercel):** Node/Edge-compatible Web API & REST handlers in `api/` (`api/chat.ts`, `api/admin.ts`) with WebCrypto Firebase ID token verification and Firestore REST
- **Mobile:** Capacitor 7 Android wrapper (`android/`)
- **Verification:** Vitest, Testing Library, Firebase Firestore Rules Emulator (`@firebase/rules-unit-testing`), Playwright E2E, `tsc --noEmit`, `oxlint`, `@firebase/eslint-plugin-security-rules`

## Local Setup

### Prerequisites

- Node.js 22+ and npm
- Java 21+ (required only when running Firestore Security Rules emulator tests via `npm run test:rules`)

### Install & Run

```bash
npm ci
cp .env.example .env.local # fill in optional Firebase/Groq/Drive keys as needed
npm run dev                # starts Vite dev server on http://localhost:3001
```

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server on port 3001 (includes `/api/chat` dev middleware) |
| `npm run lint` | Run strict `tsc --noEmit`, `oxlint src api tests`, and `eslint` on `firestore.rules` |
| `npm test` | Run Vitest unit and component test suites |
| `npm run test:rules` | Run Firestore Security Rules tests against local Firestore Emulator |
| `npm run test:e2e` | Run Playwright end-to-end smoke suite |
| `npm run test:all` | Run `lint`, `test`, `test:rules`, `build`, and `test:e2e` sequentially |
| `npm run build` | Build production web & PWA bundle into `dist/` |
| `npm run android:build` | Build web bundle, sync Capacitor Android project, and compile Debug APK |
| `npm run deploy:firestore` | Deploy `firestore.rules` and indexes to production Firebase project |

## Repository Structure

```text
api/                     Vercel serverless endpoints (/api/chat, /api/admin) and _lib helpers
android/                 Capacitor Android native project
docs/                    Architecture decisions, UI/coding patterns, progress, and feature specs
public/                  PWA manifests, icons, and unified push-sw.js helper
scripts/                 CLI utilities, icon generators, and Firestore emulator runner
src/
  components/            Reusable UI controls, sheets, modals, and charts
  core/                  Pure financial math, split integrity, guards, VietQR, export engine
  hooks/                 Custom React hooks (viewport, offline/PWA, backup, escape key)
  i18n/                  Vietnamese & English translations
  lib/                   Firebase SDK initialization, local IndexedDB store, session purge
  services/              Firestore workflows, local sync, AI client, admin gateway, Drive backup
  types/                 Core TypeScript domain models
  views/                 Top-level route/tab views and cohesive view submodules
tests/                   Vitest suites, Firestore security rules specs, and Playwright E2E
firestore.rules          Immutable ledger, RBAC, moderation, and restoring lifecycle security rules
security_spec.md         Core data invariants and adversarial attack test catalog
```

## Documentation

- [Security Specification](security_spec.md)
- [Architecture & Engineering Decisions](docs/DECISIONS.md)
- [Engineering Patterns](docs/PATTERNS.md)
- [Progress Log](docs/PROGRESS.md)
- [Test Plan](docs/TEST_PLAN.md)
