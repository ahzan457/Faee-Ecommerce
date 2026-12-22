# FAEE · Luxury E-commerce API

Production-grade Express + Supabase backend in strict MVC structure.

```
faee-backend/
├─ src/
│  ├─ server.js                    boot, health, security, graceful shutdown
│  ├─ config/
│  │  ├─ env.js                    fail-fast environment validation
│  │  └─ supabase.js               service-role (admin) + anon clients
│  ├─ middleware/
│  │  ├─ requireAuth.js            HS256 JWT auth + role gating
│  │  ├─ validation.js             declarative input validation
│  │  ├─ rateLimit.js              sliding-window per-IP limiter
│  │  ├─ security.js               security headers + CORS allowlist
│  │  └─ errorHandler.js           ApiError, DB error mapping, sanitised 500s
│  ├─ controllers/                 auth · products · cart · orders · newsletter
│  ├─ services/                    stripe · try-on · mailService · smtpClient
│  └─ routes/                      one router per module
└─ supabase/schema.sql             tables, constraints, FKs, RLS, place_order()
```

## 1 · Verify before boot

```bash
npm run check:env   # deep-audit .env — placeholders, JWT role claims, entropy
npm run verify      # static verification: link graph, routes, controller↔SQL, RLS
```

`npm run verify` performs static analysis only — it never executes the server
or touches credentials, and reports `PASS`/`FAIL` per verification group.
Wire `FAEE_STRICT_ENV=1 npm run verify` into CI to make environment readiness
block the build.

## 2 · Configure

Fill `.env` with your real Supabase credentials (`SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). The process exits at boot
with a precise message if anything is missing or still a placeholder — by
design. Supabase keys are validated structurally: they must decode to JWTs
whose payload `role` is exactly `service_role` / `anon`, so a hardcoded mock
value can never pass.

## 3 · Provision the database

Two equivalent, idempotent entry points ship in-repo:

| Artifact | Apply with |
|---|---|
| `supabase/schema.sql` | Supabase → SQL Editor (interactive master) |
| `supabase/migrations/0001_init_faee_schema.sql` | `supabase db push` / CLI migrations |

Both create:

- `profiles`, `products`, `cart_items`, `orders`, `order_items`, `subscribers`
- CHECK constraints, UNIQUEs, composite & cascading foreign keys
- `updated_at` triggers, performance indexes
- **Row Level Security enabled on every table with no public policies** —
  only the API's service_role key can touch the data
- `place_order(p_user_id, p_items, p_customer, p_shipping)` — atomic checkout
  RPC with row-locking (`SELECT … FOR UPDATE`), server-side price authority,
  stock decrement and cart clear in a single transaction

## 4 · Run

```bash
cd faee-backend
npm install
npm run dev     # nodemon
npm start       # node src/server.js → http://localhost:3001

# or, from the repository root (delegates to faee-backend):
npm install
npm start
```

Open the storefront from the API itself so the browser uses same-origin
requests: `http://localhost:3001/index.html`, `http://localhost:3001/orders.html`.
`.env` is loaded from `faee-backend/.env` regardless of the working directory.
The client also falls back to `http://localhost:3001` / `http://127.0.0.1:3001`
when the storefront is served from another local port (for example Live Server
on `127.0.0.1:5500`), and `HOST=0.0.0.0` makes the API reachable on both
loopback addresses.

Verify the API:

```bash
curl http://localhost:3001/api/health
```

## Endpoints

| Method | Path                   | Auth   | Notes                                        |
|--------|------------------------|--------|----------------------------------------------|
| POST   | /api/auth/register     | —      | bcrypt cost 12 · new → 201 · existing customer refreshed → 200 (dev default; `ALLOW_REGISTER_CREDENTIAL_REFRESH`) |
| POST   | /api/auth/login        | —      | strict bcrypt compare, timing-equalised      |
| GET    | /api/products          | —      | filters, search, sort, pagination            |
| GET    | /api/products/:id      | —      |                                              |
| POST   | /api/newsletter           | —   | FAEE Circle: stores Name+Email + emails main inbox (alias: /api/newsletter/subscribe) |
| GET    | /api/cart              | Bearer | subtotal & computed meta                     |
| POST   | /api/cart              | Bearer | stock-aware merge                            |
| PUT    | /api/cart/:id          | Bearer | quantity 0 removes the line                  |
| DELETE | /api/cart/:id          | Bearer |                                              |
| DELETE | /api/cart              | Bearer | clear bag                                    |
| POST   | /api/orders/checkout   | Bearer | atomic RPC; shrunk stock → 409               |
| GET    | /api/orders            | Bearer | order history with line items                |
| GET    | /api/orders/:id        | Bearer | owner-scoped                                 |
| GET    | /api/health            | —      | unthrottled monitor probe                    |

## "Join the FAEE Circle" email notifications

Every submission to `POST /api/newsletter` (or `/api/newsletter/subscribe`) is
validated (`name` 2–100 chars, valid `email`), stored in Supabase `subscribers`
(idempotent; optional `name` column via `supabase/migrations/0008_subscribers_name.sql`),
and emailed to FAEE's main inbox. The response always carries a clear delivery
status, and the endpoint never crashes when email is not configured:

```json
{
  "status": "success",
  "stored": true,
  "delivery": "sent | not_configured | stored_only | skipped_duplicate",
  "email": { "configured": true, "sent": true, "provider": "resend", "status": "sent" }
}
```

Configure **one** provider in `faee-backend/.env` (see `.env.example` for all keys):

| Provider | Required keys | Notes |
|---|---|---|
| Resend (recommended) | `FAEE_MAIN_INBOX`, `RESEND_API_KEY`, `MAIL_FROM` | HTTPS API, zero extra packages; verify the sending domain (or use `onboarding@resend.dev` for testing) |
| Gmail / Workspace SMTP | `FAEE_MAIN_INBOX`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Use a 16-char App Password; port 587 STARTTLS or 465 TLS. Built-in SMTP client — no nodemailer needed |
| Apps Script / webhook | `FAEE_MAIN_INBOX`, `MAIL_WEBHOOK_URL`, optional `MAIL_WEBHOOK_SECRET` | POSTs JSON `{ event:"faee.circle.subscribed", name, email, to, from, replyTo, subject, text, html, submittedAt }` |

Optional: `MAIL_PROVIDER=auto|resend|smtp|webhook|none` (default `auto` tries
Resend → webhook → SMTP). Recipient resolution: `FAEE_MAIN_INBOX` →
`CONTACT_EMAIL` → `MAIL_TO` → `mohamedahzan768@gmail.com` (built-in default
when all three are unset). Apply `supabase/migrations/0008_subscribers_name.sql`
(or the equivalent `schema.sql` column) so both Name and Email persist.

When email is not configured, `/api/health` shows
`circleMail.configured: false`, startup logs print the exact `.env` keys, and
each stored submission returns `delivery: "not_configured"` (the storefront
still shows success and keeps the member in Supabase). If the database and
email both fail, the API returns an error so the storefront's local retry queue
(`localStorage: faee_circle_queue_v1`) delivers the submission once the backend
is reachable again.

**Google Apps Script relay example** (`doPost`):

```js
function doPost(e) {
  var data = JSON.parse(e.postData.contents);
  if (data.secret && data.secret !== 'YOUR_SHARED_SECRET') {
    return ContentService.createTextOutput('forbidden');
  }
  MailApp.sendEmail({
    to: data.to || 'mohamedahzan768@gmail.com',
    subject: data.subject,
    htmlBody: data.html,
    body: data.text,
    replyTo: data.replyTo
  });
  return ContentService.createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}
```

## Account & credential reset (fresh start)

Accounts live in Supabase `public.profiles`; passwords are bcrypt (cost 12)
hashes and sessions are HS256 JWTs bound to `profiles.token_version`.
`CREATE ACCOUNT` on an existing customer email now refreshes `password_hash`
with the newly entered password and bumps `token_version` (revoking old
sessions) — enabled by default in development/test, disabled by default in
production unless `ALLOW_REGISTER_CREDENTIAL_REFRESH=true`. Admin profiles are
never overwritten through the public endpoint.

Maintenance script (uses the service-role API; never prints hashes):

```bash
# from the repo root
npm run reset:accounts -- list
npm run reset:accounts -- purge-test --with-orders --yes   # remove synthetic QA accounts + their test orders
npm run reset:accounts -- purge-empty --yes                # remove customer accounts with no orders
npm run reset:accounts -- delete someone@example.com --with-orders --yes
npm run reset:accounts -- reset someone@example.com --password 'FreshPass2026'
```

`reset` replaces the bcrypt hash with the supplied (or generated, printed
once) strong password and bumps `token_version` so every old session is
invalidated while order history and tracking numbers remain intact. Destructive
commands require `--yes`; add `--dry-run` to preview.

## Security posture

- Zero fallbacks: no placeholder credentials, no silent degradation.
- All handlers are `asyncWrap`-wrapped — no lost rejections.
- Client error messages are sanitised; internals only in development logs.
- Per-IP rate limits: general 300/15 min · newsletter 5/10 min (auth sign-in / register are not attempt-limited).
- Security headers (nosniff, DENY, strict referrer, HSTS in production).
- JWTs: HS256 allowlist only; algorithm confusion is structurally impossible.
