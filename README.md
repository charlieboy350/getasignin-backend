# Get a Signin API

Backend for [getasignin.com](https://getasignin.com): customers create projects, each with a sandbox and a live app, and add passwordless, email-verified sign-in to their website.

**Words used in this codebase**

- **Account / customer**: someone who signs up to Get a Signin and builds projects.
- **End user**: a person who signs in on a customer's website.
- **Identity**: an email Get a Signin has verified. It's verified once and shared by every project, but each project (and each of its sandbox and live apps) gets its own end user.

Everyone signs in without a password: customers on the dashboard, and end users on customers' sites. They type their email and enter a 6-digit code or click the link in the same email.

## Stack

Node.js 22, Express 5, TypeScript, Knex and PostgreSQL. Tests use Vitest and Supertest against a real database.

## Getting started

```bash
cp .env.example .env      # then fill in DATABASE_URL and JWT_SECRET
npm install
npm run migrate
npm run dev               # http://localhost:4000
```

With `MAIL_TRANSPORT=console`, emails (codes, links, invites) are printed to the terminal. Set `MAIL_TRANSPORT=ses` to send them with Amazon SES. On EC2, give the instance a role that can call `ses:SendEmail`.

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
    auth/                Customer passwordless sign up and login
    projects/            Projects, branding, sign-in and profile form settings, friction scores
    apps/                Sandbox and live apps: keys, domain lock, redirect URL, live switch
    team/                Members and email invites
    endUsers/            A project's end users: list, export CSV, stats, delete
    signin/              The hosted sign-in flow for end users, Google, code exchange
    admin/               Super admin stats, customers and projects
tests/
```

## API overview

All routes live under `/api/v1`. Send `Authorization: Bearer <accessToken>` where needed. Errors look like `{ "error": { "code", "message", "details" } }`, and validation errors list each field in `details`.

**Auth**: `POST /auth/signup`, `/auth/login` (emails a code and link), `/auth/verify-code`, `/auth/verify-link`, `/auth/refresh`, `/auth/logout`, `GET|PATCH /auth/me`

**Projects**: `GET|POST /projects`, `GET /projects/business-types`, `GET|PATCH|DELETE /projects/:id`, `PUT /projects/:id/settings/branding`, `PUT /projects/:id/settings/signin`, `PUT /projects/:id/settings/profile-form`, `POST /projects/:id/settings/score`

**Apps** (`:env` is `sandbox` or `live`): `GET /projects/:id/apps`, `PATCH /projects/:id/apps/:env`, `POST /projects/:id/apps/:env/rotate-secret`, `POST /projects/:id/apps/:env/verify-domain`

**End users** (`:env` is `sandbox` or `live`): `GET /projects/:id/apps/:env/users`, `GET .../users/export`, `GET .../users/stats?days=30`, `DELETE .../users/:endUserId`

**Team**: `GET /projects/:id/members`, `DELETE /projects/:id/members/:accountId`, `GET|POST /projects/:id/invites`, `DELETE /projects/:id/invites/:inviteId`, `POST /invites/accept`

**Super admin**: `GET /admin/stats`, `GET /admin/accounts`, `GET /admin/projects`

## How keys work

Each project gets a sandbox app (`pk_test_…`, `sk_test_…`) and a live app (`pk_live_…`, `sk_live_…`). Secret keys are 96 hex characters, stored only as a bcrypt hash (salt rounds 7), and shown once when created or rotated. Sandbox is on from the start and capped at 100 registrations. Live can only be switched on after the domain is verified with a DNS TXT record and an https redirect URL on that domain is set.

## Irritation vs security

Every project returns a `formScore` with `security` and `irritation` from 0 to 100 and the factors behind them. Stronger settings (required 2FA, captcha) raise security but also irritation. Extra profile fields only raise irritation. `POST /settings/score` previews a score before saving.

## End user sign-in flow

The hosted sign-in page on getasignin.com drives these public routes (under `/api/v1/public`):

1. `POST /flows` with `publishableKey`, `referrer` (the customer page, must be on the locked domain) and an optional `state`. If the browser already verified its email with Get a Signin, the status is `consent` and the page shows "Continue as ...".
2. `POST /flows/:id/email` (with `captchaToken` when the project turns on Turnstile or reCAPTCHA), then `POST /flows/:id/verify` with the code, or `POST /verify-link` with the link token. Or `GET /flows/:id/google` for Google. Sandbox responses include `sandboxCode`, so testing doesn't need an inbox.
3. `POST /flows/:id/allow` for the "Continue as" step.
4. `POST /flows/:id/location` (optional, if the project collects location) and `POST /flows/:id/profile` with the fields the project turned on.
5. When finished, the response has `redirect: { url, method: "POST", fields: { code, user, state } }`. The page posts those fields to the customer's redirect URL.
6. The customer's server calls `POST /token` with `Authorization: Bearer sk_...` and `{ code }` to get trusted user data. Codes work once and last 5 minutes.

The data includes the profile, IP, IP location (from ipinfo.io, or CloudFront/Cloudflare headers when present), browser location if allowed, provider, first sign-up, previous sign-in and sign-in count.
