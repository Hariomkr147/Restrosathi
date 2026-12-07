# Production-readiness audit — 13 October 2026

**Verdict: NOT READY FOR PRODUCTION. Supplying API keys alone will not make this candidate ready.**

Reviewed `f0c7222` on `phase-6-infrastructure`, including the 14 pre-existing modified files in the working tree. This is a code/evidence audit with fresh checks, not a successful deployment certification. No application source was changed for this audit. Existing plan checkboxes and historical progress were preserved.

## Fresh verification

Commands used the repository-local Node **22.23.3**. AI/WhatsApp fakes were explicitly selected for unit/build/browser-collection commands. No live provider request was made.

| Check | Result |
|---|---|
| `npm run typecheck` | PASS, exit 0. The six errors seen in the previous audit are no longer present. |
| `npm run lint` | Exit 0: **0 errors, 29 warnings**. This does not close R01: numerous `no-explicit-any` suppressions remain, including ones introduced by the latest repair commit. The plan forbids using suppressions to satisfy gates. |
| `npm run test:unit` | FAIL: **180 passed, 2 failed, 32 files**. `ai/facts.test.ts` and `cron.test.ts` require a database and fail with P1001 at `127.0.0.1:15432`. The former attempts destructive cleanup through the ambient database connection; see A01. |
| `npm run test:e2e -- --list` | PASS: **168 tests collected in 33 files**. Collection is not execution or acceptance. |
| `npm run build` | FAIL loading `next.config.mjs`: SWC native-cache ancestor DACL restriction, `ERR_SWC_NATIVE_CACHE`. This is a host/runtime blocker, not evidence that the production Linux build works or fails. |
| `docker ps` | FAIL: Docker Desktop Linux engine pipe unavailable. |
| `npm audit --omit=dev --json` | Audit exit 1: **3 high affected-package entries, 0 critical**, all in the `deepmerge-ts → @prisma/config → prisma` advisory chain. These are not three independent vulnerabilities. Review actual packaged reachability and remediation; no blind downgrade/forced fix was applied. |
| `git diff --check` | FAIL: trailing whitespace in existing working-tree edits. |
| Full integration/E2E, Linux image startup, migration rehearsal, restore and measured load | NOT RUN in this audit. Docker/database/build prerequisites were unavailable. |
| Physical devices/printer, real providers/bucket, staging security, pilot | NOT VERIFIED. User will provide access/configuration later. |

The unit runner completed before an attempted interrupt; the counts above are its final summary. Its destructive database call failed at connection initialization. Do not rerun that suite with an operational database reachable until A01 is fixed.

## Confirmed findings and required repairs

### A01 — Test isolation can endanger operational data (P1; R02/R28)

`src/lib/ai/facts.test.ts:5` deletes all MenuItem and Settings rows in `beforeEach`. It is included in the **unit** project, which loads `.env` without the integration project's dedicated `TEST_DATABASE_URL` override or database-name guard. `src/lib/cron.test.ts` also reaches the real outbox database from the unit suite. The current run failed because Postgres was unavailable; that is not a safe isolation mechanism.

Move DB cases into guarded integration setup or provide genuine DB-free mocks; explicitly prevent all unit commands from using an operational database. Run the fixture/reset rejection checks before enabling DB tests again.

### A02 — Production scheduled work uses the wrong HTTP methods (P1; R09/R18/R22/R25)

`docker-compose.prod.yml` calls outbox, reminders and alerts without `method: 'POST'`. Their route modules export only POST, so those requests receive 405. HTTP failures are not checked; `Promise.allSettled` plus swallowed errors conceals failed work. The schedule contains no weekly-report invocation. Escalation/alerts intervals also do not follow the repair schedule.

Use the specified authenticated POST jobs and intervals; inspect non-2xx responses and prove actual queue delivery, reminders, alerts and weekly scheduling with fakes.

### A03 — Backup and restore cannot yet be trusted for recovery (P1; R21/R25)

The production backup service archives the mounted WA PostgreSQL data directory while it can be running; `scripts/backup/run.ts` does not create a logical WA database dump. Missing configured backup paths are skipped. The tar-process close listener is installed only after upload completion, creating a possible missed-event hang. Compose suppresses backup failures with `|| true`, has no explicit IST timezone, and calculates `03:00 tomorrow` even when today's 03:00 has not passed.

`scripts/backup/restore.ts` copies every restored file to `path.join(filesDir, entry.name)`: directory structure is flattened and identical basenames can overwrite one another. Files are installed before `pg_restore` succeeds, leaving a partially restored destination on failure. Archive paths/links are not prevalidated before extraction. The integration test still uses `describe.skipIf(!hasPgDump)` and checks file existence rather than full hashes/structure and failure safety.

Preserve paths, stage and validate restoration, create consistent WA session backups, propagate failures, and run the full PG17/Floci DB+files drill. Encryption unit tests passing does not establish recoverability.

### A04 — Weekly reports calculate the wrong sales and can permanently miss delivery (P1; R18)

`src/lib/reports/weekly.ts:81` selects both OPEN and SETTLED bills by **generatedAt**, not settled bills by settlement time. Sales, count and best-day/hour can therefore include unpaid drafts and the wrong reporting week.

`src/app/api/cron/weekly-report/route.ts` commits the weekly log through `generateWeeklyReport` before a separate transaction queues the message. Failure between these commits leaves a log that makes the retry return “already generated” without sending. AI insight output is truncated but not checked against the promised fact-only/no-URL restrictions.

Correct the settlement window/facts; atomically record the scheduled report and outbox message; test the failure/retry and concurrent-worker cases.

### A05 — Preflight does not validate the application's real settings shape (P1; R24)

`scripts/preflight-checks.ts` expects `settings.ownerPhone` and string-like `settings.hours.length`. Actual settings use **ownerAlertPhone** and a structured hours object. The unit fixture invents the expected shape, so its green result does not prove the executable preflight can pass valid settings. `scripts/preflight.ts` compares the current seed-owner password with the stored password as a demo detector, potentially rejecting a legitimate provisioned owner. Unexpected errors only reach `run().catch(console.error)` without setting a nonzero exit code.

Test the real snapshot contract, known demo credentials and unexpected-error exit behavior. Reconcile provider/env names and cron validation with the actual runtime.

### A06 — Booking transitions and customer messages remain inconsistent (P1; R09/R11)

Date-pair locks improve confirmation capacity handling. However, `cancelByToken` and `markBookingStatus` still validate state before unconditional updates; they do not share confirmation's lock discipline. Concurrent decisions can overwrite a state checked earlier, and repeated cancellation can enqueue another message. This is a code-level race finding; it was not reproduced against a DB in this audit.

`requestBooking` formats acknowledgement date/time using UTC ISO slices; confirmation combines a UTC date with an IST time. Early-morning IST bookings can receive the wrong date, and acknowledgements the wrong time. Persist and use the requested locale, format both fields in IST, and make all transitions conditional/serialized with their notifications and required audit entries.

### A07 — Public table data exposes the linked customer's full phone (P1; R10/R14/privacy)

`src/lib/orders/session-view.ts:59` includes the full customer phone and verification timestamp in the view returned by the public table page and status endpoint. `JoinRewards` displays the phone. The balance action now checks the verified-phone cookie, but that does not protect this separate public response. Another device with the table code can receive the phone without verifying it.

Remove or mask personal identity from shared table responses and expose personal rewards state only through the verified identity path. Shared ordering/bill visibility can remain as specified.

### A08 — AI/marketing validation still has holes (P1/P2; R17/R19)

The generated and saved campaign checks allow an arbitrary URL whenever the same text also contains `APP_URL`. They require only the substring `STOP`, not the required localized unsubscribe sentence. `markCampaignSentAction` accepts staff, does not bind the send row to the supplied campaign ID, and rewrites `sentAt` on every retry, so it is not the required owner-only/idempotent operation.

Feedback PII filtering misses formatted phone numbers such as `+91 98765 43210`; theme references accept fractional indexes; reply restrictions only cover a limited English pattern. `OpenRouterProvider` hardcodes its model and a 150-token output budget for every use, although marketing requires three complete variants and summaries require structured output; `AI_MODEL` in configuration is not read.

Validate exact allowed URLs/placeholders, locale and unsubscribe text at persistence; bind and condition mark-sent; strengthen PII/output checks and test each provider contract with captured fake inputs. Verify the selected real model later with the user's account, not by assuming a key fixes these contracts.

### A09 — Production installation is not reproducible (P1; R02/R25)

`Dockerfile:5` copies only package.json and runs forced `npm install`; it does not install the committed lockfile. package.json again directly requires `@swc/core-win32-x64-msvc` as a dev dependency. A clean supported Linux installation and image build are still required, followed by startup/migration/restart/cron checks. Keep platform-native packages optional/transitive as appropriate and use the verified lockfile.

### A10 — Required acceptance tests are still placeholders or incomplete (P1; R06/R08/R14/R15/R23/R28)

- `tests/e2e/phase-5-exit.spec.ts`: only `expect(true).toBe(true)`.
- `tests/e2e/accounts.spec.ts`: opens contexts but never creates a staff account or logs in.
- `src/lib/feedback/feedback.int.test.ts`: only checks function existence.
- `tests/e2e/loyalty.spec.ts`: assumes OTP 123456 despite random issuance, then stops at initial balance; no earn/redeem/next-bill sequence.
- Billing concurrency coverage still includes uncontrolled Promise.all overlap and permissive outcomes rather than all required coordinated races.
- Browser collection succeeding does not validate Hindi, accessibility, responsive layouts, settlement, printer output or provider outages.

Replace these with the exact planned business assertions and run full suites against one release candidate. Do not count placeholders or missing prerequisites as passes.

### A11 — No measured load result exists (P1 release gate; R26)

`scripts/loadtest/run.ts:65` explicitly remains a stub. It seeds/deletes data but starts no traffic loop and outputs zero orders/polls. Its database guard uses a raw URL suffix instead of the parsed database name. The only saved result is labelled simulated.

Implement guarded real five-minute traffic, valid staff tokens and independent customer identities; record actual latency/error/duplication/pool results against the original thresholds. Do not run the present stub against useful data.

### A12 — UI and release evidence remain incomplete (P2; R00/R27/R28/R29)

JoinRewards still contains hardcoded English and raw palette classes. Current manual keyboard/contrast/Hindi/360px checks and the 150 KB production JS measurements have not passed. The repair plan checks 26 of 30 units, but leaves R00/R26/R27/R28 open; the checked units above still fail their contracts. Its header says implementation has not started. H01–H08 are checked despite no recorded human sign-off and pending HUMAN-TODO entries.

HANDOVER still says `AI_PROVIDER=gemini`; actual code selects openrouter/fake. Production env examples omit OTP/cookie/WA configuration and do not match the documented provider contract. Reconcile records after verification and issue a candidate-specific handover with measured recovery/load artifacts.

### A13 — Dependency finding needs current deployment-specific triage (P2; R03/R28)

The fresh production audit reports the deepmerge-ts recursive-object stack-exhaustion advisory through Prisma. The production Dockerfile copies the builder's entire node_modules tree into `/prisma-cli/node_modules`, so “dev-only” classification by itself is not sufficient. Review actual input reachability and fixed compatible versions, record an explicit disposition, and repeat the audit after the final lockfile/image repair. No exploitability claim is made from package counts alone.

## What has improved

TypeScript now passes; the earlier marketing import/type errors are fixed. Test collection works. There are substantive implementations for OTP rate/consumption locking, consent transaction propagation, bill/redemption recalculation, booking date locks and V2 backup authentication. The unit run has 180 real passing cases. These improvements are useful, but do not substitute for unresolved business and deployment acceptance.

## Things Hariom can provide later

Configure values privately in the deployment environment/password manager; do not put real secrets in tracked files or the audit report.

| Area | Values/access needed | What can be completed before then |
|---|---|---|
| Hosting | Owned staging/VPS access, target hardware, domain/DNS; DATABASE_URL, POSTGRES_PASSWORD, DOMAIN, APP_URL and aligned SITE_URL if retained | Docker build, migrations, job schedules and fake-provider acceptance |
| WhatsApp | Paired business/spare number, WA_AKG_URL, WA_AKG_API_KEY, WA_AKG_SESSION_ID, WA_WEBHOOK_SECRET; verify endpoint paths on the actual pinned service | Fake OTP/booking/outbox/outage tests |
| AI | OPENROUTER_API_KEY; approve selected model, spending cap and real-language evaluation. Use AI_PROVIDER=openrouter only when configured | Fake-provider grounding, quota, privacy and output-validation tests |
| Backup storage | S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION, S3_FORCE_PATH_STYLE; separately stored BACKUP_ENCRYPTION_KEY | PG17/Floci backup and scratch restore with files/session data |
| App secrets/provisioning | Independent CRON_SECRET, OTP_SECRET, COOKIE_SECRET; strong initial SEED_OWNER_PASSWORD and SEED_STAFF_PIN | Fake/local setup. These are generated secrets, not API purchases |
| Restaurant | Real bilingual menu/prices/photos, address, hours, contact/owner-alert number, review URL, applicable identifiers, accountant-approved tax setup | Fictional Saffron Tadka demo |
| Launch sign-off | Real bucket/fresh-host restore, authorized staging security/load, real-server preflight, Android/tablet/80mm printer checks, staff training and pilot approval | All local code and automated gates |

No payment-gateway API is required for this scope: staff record Cash/UPI/Card payments.

## Recommended completion order

1. Fix test isolation, restore reliable Node22/Linux builds and replace suppressed/placeholder verification.
2. Repair scheduler, backup/restore, preflight, report calculations/delivery, booking races/time formatting and privacy/AI validation.
3. Run the original integration/E2E/concurrency, bilingual/accessibility/bundle, recovery and measured-load gates on one candidate; reconcile plan/progress/handover evidence.
4. Configure real services and complete H01–H08. API access is deferred work, not an explanation for the local code defects.

This audit does not certify unexecuted integration, browser, deployment or human gates. Public launch remains a no-go until the software blockers and real-world sign-offs are closed.
