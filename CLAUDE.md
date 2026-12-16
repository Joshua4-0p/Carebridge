# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Read `AGENTS.md` first.** It holds the product summary, the UI consistency checklist (§2a), git workflow (§3: work on `main`, conventional commits, no force-push), the status log (§6, update it after each chunk of work), codebase rules (§7) and the backend gaps the UI must design around (§8). Where docs and code disagree, the code wins. AGENTS.md §4 says "14 stacks, one API each"; it is now 4 stacks and 1 API.

CareBridge ("Health Track" in the backend) is an offline-first health PWA for Buea, Cameroon. It has triage (RED/AMBER/GREEN), paid async doctor consults (Fapshi mobile money), facilities, and Tier 2 services. Roles: Patient, Doctor, Operator, Admin. The dev machine is Windows; use Git Bash for `make`.

## Folder map

```text
Backend/                 Python CDK app + Lambdas (us-east-1 only)
  app.py                 4 stacks: HealthTrack-{Data,Governance,Auth,Api}-<env>
  health_track/
    config.py            per-env Config (fee, origins, budget); values in cdk.json
    data_stack.py        TABLES dict: name -> (pk, sk, GSIs, ttl); KMS key; S3 buckets
    auth_stack.py        patient pool (self sign-up) + staff pool (MFA, no sign-up)
    api_stack.py         ONE RestApi; per-domain route tables; public_routes; throttles; alarms
    lambdas/<domain>/    one module per route, each exposing handler(event, context)
  lambda_layers/common/python/health_track_common/
    router.py            the entry point of every domain Lambda (ROUTES env -> module)
    response.py auth.py access.py events.py fapshi.py anonymous.py params.py locale.py
    rules/               triage rule engine (server source of truth)
  tests/                 pytest + moto, one file per domain; test_infrastructure.py synths CDK
  scripts/               bootstrap_params.py (SSM), seed_facilities.py, seed_i18n.py
Frontend/                React 19 + TS 6 + Vite 8 + Tailwind v4 PWA ("@/" = src/)
  src/api/               client.ts, endpoints.ts (core), services.ts (Tier 2), anonymous.ts,
                         doctor-applications.ts, types.ts, mock*.ts (one mock per API file)
  src/auth/              oidc-client-ts session; demo sign-in when Cognito is unset
  src/offline/           db.ts (Dexie), outbox.ts, sync.ts, voiceRecorder.ts, facilities.ts
  src/triage-engine/     TS mirror of Backend .../health_track_common/rules/
  src/design/components/ shared UI (AppPage, Field, Toast, Staff.tsx, StreetMap, ...)
  src/features/<area>/   screens; src/app/layouts/ = Public/Patient/Staff shells
  src/lib/               form.ts (validation), maps, receipt, format, hooks
docs/                    BACKEND_FEATURE_MAP, DESIGN_LANGUAGE (v2, current), REDESIGN_BUILD, ...
audit/                   system/cloud audits and remediation report
```

## Commands

Frontend (`cd Frontend`):

```bash
npm install
npm run dev:mock        # :5174, mock API + demo sign-in (.env.mock overrides .env.local)
npm run dev             # :5173, real API if any VITE_API_* URL is set, else mock
npm run typecheck       # tsc --noEmit
npm run lint            # eslint .
npm test                # vitest run
npx vitest run src/triage-engine/engine.test.ts   # one file
npx vitest run -t "fast breathing"                # by name
npm run build           # tsc -b && vite build (+ service worker)
npm run format          # prettier + tailwind class sort
```

Backend (`cd Backend`):

```bash
python -m venv .venv && .venv/Scripts/python -m pip install -r requirements.txt -r requirements-dev.txt
make install            # same, into the current python
make test               # python -m pytest tests/ -q (moto; no AWS)
python -m pytest tests/test_consultation_handlers.py::test_name -q
make synth | nag | audit | diff ENV=dev     # nag = cdk-nag AwsSolutions, must be clean
make deploy ENV=dev     # Data stack -> SSM params -> all stacks   (real AWS: ask first)
make seed ENV=dev       # facilities + i18n (idempotent)
```

Infrastructure changes need `make test nag audit` to pass and a reviewed `make diff` (RUNBOOK §1a). The AWS budget is $3 a month, and the account-wide Lambda concurrency limit is 10, shared with other projects.

## Request flow (consultation, end to end)

1. **UI:** `features/consult/ConsultNew.tsx` calls `createConsultation()` (`features/consult/actions.ts`). It writes a `LocalConsultation` (ulid `local_id`, `sync_state: "queued"`) to Dexie, calls `enqueue("consultation", local_id)`, then `syncOutbox()`.
2. **Sync:** `offline/sync.ts` drains the outbox. `consultApi.create()` calls `POST /consultations`, and the server `consultation_id` is stored on the local record. Messages are batched into `POST /sync`, and voice notes go through a presigned S3 PUT followed by `POST /consultations/{id}/messages`. Failures back off (2 s up to 60 s); after 5 attempts the item is marked `failed`. `ApiError.status === 0` means offline, which aborts the run without counting an attempt.
3. **HTTP:** `api/client.ts` `request(service, path, opts)` sends the Cognito ID token as `Authorization: Bearer` and `Accept-Language`. On a non-2xx response it throws `ApiError(status, body.error)`, and the UI shows `friendlyError(e)`. In mock mode the same call goes to `mockRequest`.
4. **Gateway:** the Cognito authorizer, unless the route is in `public_routes` or under `/anonymous/*`. Anonymous routes check the `X-Anonymous-Session` header in the handler.
5. **Lambda:** `router.handler` looks up `"POST /consultations"` in `ROUTES` and runs `post_consultation.handler`. It parses the body (non-dict → 400), validates the fields and derives the identity server-side. `patient_id` is the caller or `"{sub}#{member_id}"` for a household member. `urgency` comes only from the caller's stored triage result. Body values for these fields are ignored. The handler writes to DynamoDB, logs `events.record(...)` and returns `ok(item, 201)`.
6. **Lifecycle:** `pending_payment` → `paid` → `open` → `closed`. A payment moves to `paid` when `fapshi.confirm_payment` runs: one DynamoDB transaction marks the payment confirmed and the consult paid, triggered by the webhook or, outside prod, by Admin `POST /payments/{id}/simulate`. A doctor claim moves `paid` → `open` only if the case is still `paid` (409 otherwise). Only the assigned doctor can close. The doctor queue reads the `StatusUrgencyIndex` GSI and sorts by urgency rank in code.

## Conventions

### Backend handlers

- One file per route. Wrap the whole handler in `try/except Exception` → `logger.error` + `err(500, "Internal server error")`. Return only `ok(body, status)` or `err(status, msg)`; errors have the shape `{"error": msg}`.
- Auth: use `health_track_common.auth.require_group(event, "Doctor", ...)`, which returns `(user_id, error_response)`. It drops staff groups that aren't in staff-pool tokens. Use `access.py` for consultation ownership (`can_read`, `writer_role`). Never take the role, owner, urgency or price from the body.
- Use DynamoDB conditional writes for state transitions and idempotency (`ConditionExpression`), and map `ConditionalCheckFailedException` to 409, or to `conflict`/`duplicate` per item in `/sync`. Parse floats with `parse_float=Decimal`; `response.py` serializes `Decimal` and sets values back to JSON.
- Timestamps are epoch **milliseconds** (int). Table and env names come from env vars (`<X>_TABLE`), wired in `api_stack.py`.
- Notifications use `events.publish(...)`, which is best-effort and must never fail the request.
- **New endpoint:** add the module, add it to the domain's `routes={...}` and env/grants in `api_stack.py`, add it to `public_routes` and `public_throttle` if it is unauthenticated, add a test in `tests/test_<domain>_handlers.py`, then update the frontend API file and its mock, and `docs/BACKEND_FEATURE_MAP.md`.

### Frontend

- TS strict, `erasableSyntaxOnly` (no `enum`, `namespace` or parameter properties) and `verbatimModuleSyntax` (`import type`). Prettier: no semicolons, double quotes, 80 columns. Use `cn()` + `cva` for variants.
- Every patient write goes through Dexie + the outbox, with a client id (`result_id`/`client_message_id` from `ulid`), and shows its `sync_state`.
- Reads use TanStack Query polling: `refetchInterval: online && visible ? 20_000 : false`, with an "updated at" label. There is no realtime.
- Forms use `lib/form.ts` rules + `Field`. Errors show on blur or after a submit attempt.
- **Changing an endpoint shape means changing its mock** (`mock.ts` / `mock-services.ts` / `mock-doctor-applications.ts`).
- Dexie schema: `db.ts` is at `version(1)`. Adding or changing an index needs a new `this.version(n)`; never edit v1 in place once it has shipped. Logout calls `clearClinicalData()` because phones are shared.
- UI: tokens only (`@theme` in `src/index.css`) and shared components only. RED/AMBER/GREEN are reserved for triage urgency. A RED result leads with "Call 15". Every triage result says "advisory, not a diagnosis". Check 375, 1280×620, 1536×730 and 1440.

## Gotchas

- **Triage rules exist twice.** Change `Backend/.../health_track_common/rules/` and `Frontend/src/triage-engine/` together, along with `test_triage_rules.py` and `engine.test.ts`. The server result always replaces the local one (`adoptServerTriage`). The path in `engine.ts`'s header comment is stale.
- Triage results sync through `POST /sync` (which keeps the phone's `result_id`). Never use `POST /triage` for them: it mints a new id, and consult creation then fails with 400.
- `POST /consultations` is idempotent on `client_consultation_id` (the outbox sends the local ulid; the server derives `consultation_id = uuid5(sub:client_id)`). Never change `CLIENT_ID_NAMESPACE` in `post_consultation.py`. Household, Tier 2 request and anonymous consultation creation still have no dedup key, so they stay online-only (feature map §5 #17–18).
- Consultation fee is **one** server-side value (`consultation_fee_xaf`, 2000 XAF in `config.py`/`cdk.json`); the frontend shows `env.consultationFeeXaf` before payment and the server's `amount_xaf` after. No per-type fees. Refunds (`needs_refund` payments) are out of scope until the owner's analysis.
- **Vitest from Git Bash fails** ("failed to find the runner") because `/d/...` resolves to a lowercase drive. Run `npm test` from PowerShell or a `D:\` path.
- Backend tests use the venv: `Backend/.venv/Scripts/python -m pytest` (the full suite takes about 4 minutes).
- `doctor/get_queue.py` and `doctor/claim_consultation.py` define their own `_require_doctor`, which skips the staff-pool issuer check that `require_group` does. Don't copy that pattern.
- `Frontend/.env` is tracked and holds placeholders only; real values go in `.env.local`. Never commit `Backend/.env`.
- Screens for rides, call-a-doctor and doctor profiles exist but are deliberately unrouted, because the backend has no routes for them.
- Push events aren't published yet, so don't build UX that depends on notifications.
