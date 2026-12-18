# Get a Signin API

Backend for [getasignin.com](https://getasignin.com): customers create projects, each with a sandbox and a live app, and add passwordless, email-verified sign-in to their website.

**Words used in this codebase**

- **Account / customer**: someone who signs up to Get a Signin and builds projects.
- **End user**: a person who signs in on a customer's website. (Coming in step 2.)

## Stack

Node.js 22, Express 5, TypeScript, Knex and PostgreSQL. Tests use Vitest and Supertest against a real database.

## Getting started

```bash
cp .env.example .env      # then fill in DATABASE_URL and JWT_SECRET
npm install
npm run migrate
npm run dev               # http://localhost:4000
```

Without `SMTP_URL`, emails (verification links, invites) are printed to the console.

To become a super admin, put your email in `SUPER_ADMIN_EMAILS` before you sign up.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the API and reload on changes |
| `npm run build` / `npm start` | Compile to `dist` and run it |
| `npm run migrate` / `npm run migrate:rollback` | Apply or undo the latest migrations |
| `npm run migrate:prod` | Apply migrations from the compiled build |
| `npm test` | Run the tests (needs `TEST_DATABASE_URL`) |

## Folder layout

```
src/
  app.ts, server.ts      Express app and entry point
  config/env.ts          Environment variables, checked on start
  db/                    Knex connection, migrations, migrate script
  lib/                   Errors, hashing, JWT, mail, validation helpers
  middleware/            Auth, project access, error handling
  modules/
    auth/                Customer sign up, email verification, login, password reset
    projects/            Projects, branding, sign-in and profile form settings, friction scores
    apps/                Sandbox and live apps: keys, domain lock, redirect URL, live switch
    team/                Members and email invites
    admin/               Super admin stats, customers and projects
tests/
```

## API overview

All routes live under `/api/v1`. Send `Authorization: Bearer <accessToken>` where needed. Errors look like `{ "error": { "code", "message", "details" } }`, and validation errors list each field in `details`.

**Auth**: `POST /auth/signup`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `GET|PATCH /auth/me`, `POST /auth/me/password`

**Projects**: `GET|POST /projects`, `GET /projects/business-types`, `GET|PATCH|DELETE /projects/:id`, `PUT /projects/:id/settings/branding`, `PUT /projects/:id/settings/signin`, `PUT /projects/:id/settings/profile-form`, `POST /projects/:id/settings/score`

**Apps** (`:env` is `sandbox` or `live`): `GET /projects/:id/apps`, `PATCH /projects/:id/apps/:env`, `POST /projects/:id/apps/:env/rotate-secret`, `POST /projects/:id/apps/:env/verify-domain`

**Team**: `GET /projects/:id/members`, `DELETE /projects/:id/members/:accountId`, `GET|POST /projects/:id/invites`, `DELETE /projects/:id/invites/:inviteId`, `POST /invites/accept`

**Super admin**: `GET /admin/stats`, `GET /admin/accounts`, `GET /admin/projects`

## How keys work

Each project gets a sandbox app (`pk_test_…`, `sk_test_…`) and a live app (`pk_live_…`, `sk_live_…`). Secret keys are 96 hex characters, stored only as a bcrypt hash (salt rounds 7), and shown once when created or rotated. Sandbox is on from the start and capped at 100 registrations. Live can only be switched on after the domain is verified with a DNS TXT record and an https redirect URL on that domain is set.

## Irritation vs security

Every project returns a `formScore` with `security` and `irritation` from 0 to 100 and the factors behind them. Stronger settings (required 2FA, captcha) raise security but also irritation. Extra profile fields only raise irritation. `POST /settings/score` previews a score before saving.
