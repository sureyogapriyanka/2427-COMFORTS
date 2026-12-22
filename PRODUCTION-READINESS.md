# 24|27 ÉLAN Production Readiness

**Status: NOT READY for commercial launch.** Checkout and payments remain disabled unless an owner explicitly supplies approved configuration. No commit, push, deployment, production database write, DNS/hosting change, or live payment action was performed.

## Scope and baseline

- Working branch: `preview/elan-render-client`
- Reference baseline: `983a1214c20ba00437c04d0e59c2035de9109129`
- Stack: React 19, TypeScript 5, Vite 8, Tailwind 4, React Router 7 with `HashRouter`, Express 5, Mongoose 9, MongoDB.
- Existing official-domain/Cloudflare/Render behavior, API proxy prefixes, clean-root URL recovery, branding, and all 93 demo products were preserved.
- Local code and generated build artifacts were inspected. Live hosting, production configuration, and production data were not accessed for this continuation.

## Implemented in the local worktree

### Customer account and profile

- Added expiring, single-use account action tokens for email verification and password reset. Tokens are generated from cryptographically secure randomness and only SHA-256 token hashes are persisted; the token collection has an expiry index.
- Added verification/reset landing routes, confirmation APIs, password hashing, and session-version invalidation after password reset.
- Email verification now refreshes the mounted authentication context after the server sets the session cookie. The confirmation request is shared across React StrictMode effect replays so one-time tokens are not consumed twice; a failed session refresh prompts the customer to sign in.
- Added configurable external email delivery, HTTPS enforcement in production, generic account-action responses, and per-IP rate limits for verification/reset requests.
- Account email actions remain dependent on an owner-configured email provider. The provider adapter uses a JSON payload and bearer credential; verify that the chosen provider accepts this contract before enabling it.
- Customer account UI now shows order details, item/size information, tracking references, and order cancellation/return/exchange/refund requests. Request states are explicitly pending owner review.

### Admin catalog, inventory, customer, and order operations

- Added authenticated product/category create and edit screens wired to existing admin APIs. Product/category images are restricted to repository-local `/images/` asset paths; no uploads or external product images are introduced.
- Preserved existing size-wise stock management, low/out-of-stock handling, adjustment history, optimistic inventory updates, and administrator role enforcement.
- Added admin request review transitions, guarded order fulfillment transitions, optional owner-supplied tracking references, and a configurable shipping-notification action.
- The customer directory remains read-only and returns only minimal account information. Customer suspension, deletion/export, retention tooling, and a complete customer-service workflow remain unavailable.
- A refund request can be reviewed, but **no refund is sent to Razorpay**. The UI and API do not represent request approval as a completed refund.

### Checkout, stock reservation, and payment foundations

- Replaced the demo-only checkout submit handler with a feature-gated flow. The UI fetches checkout configuration, requires authentication when enabled, submits an idempotency key and delivery address, and launches Razorpay Checkout only after the backend creates an order.
- The backend validates address and line-item fields, loads prices and variant data from active non-demo database products, calculates tax/shipping from backend configuration, and reserves per-size inventory in a MongoDB transaction using a conditional stock update.
- Checkout idempotency is enforced through a unique order request key. Stock reservations have a 15-minute expiry and a periodic cleanup job; failed payments release reservations. Late captures after release are recorded as `refund_required` for owner reconciliation rather than silently treated as fulfilled.
- Checkout replay now compares a server-generated fingerprint of normalized line items and delivery details. Reusing an idempotency key with a different payload returns HTTP 409 instead of returning an unrelated existing order.
- Customer cancellation/return/exchange/refund requests use an optimistic versioned update so concurrent submissions cannot create duplicate pending requests. Refund requests require a captured/refund-required payment; an unpaid cancelled order is not eligible.
- Added server-side Razorpay test order creation, client callback verification, raw-body webhook signature verification, amount/currency checks, event-ID idempotency, payment failure handling, and test-key-ID enforcement (`rzp_test_` only). No gateway call in the automated suite reached Razorpay.
- **Commercial checkout remains disabled by default.** It also requires owner-approved non-demo catalog records, a replica-set-capable MongoDB deployment, explicit shipping/tax rules, and complete test-mode credentials. The 93 existing demo products were not changed or made purchasable.

### Policies and notifications

- Added clearly labeled owner-pending drafts for shipping, returns, exchanges, refunds, cancellations, privacy, terms, support, and FAQ. The existing About and Contact pages remain part of the site.
- Added a shipping notification email action for shipped account orders. Delivery depends on a working owner-configured provider; the site does not provide courier booking, tracking synchronization, or delivery estimates.
- No company address, contact details, registration/tax numbers, shipping fees, return windows, guarantees, or legal terms were invented.

### Final integration-review fixes

- Fixed email-verification session refresh and prevented React StrictMode from submitting a single-use token twice.
- Added checkout payload fingerprint matching to idempotency replay; a changed payload with the same key now returns HTTP 409.
- Made customer request creation optimistic/versioned and atomic, and disallowed refund requests for unpaid cancelled orders.
- Fixed first-count inventory history validation for `previousQuantity: null` and moved shipping-notification route registration to module initialization.
- Replaced deprecated Mongoose `new: true` return options with `returnDocument: 'after'`; final local startup no longer emits those warnings.
- Corrected the mobile hero grid constraint and upgraded vulnerable dependency versions; final dependency audit reports zero advisories.

## Verification results

| Check | Result | Evidence / limitation |
|---|---|---|
| `npm run typecheck` | **PASS** | TypeScript completed with no errors after final server changes. |
| `npm test` | **PASS — 36/36** | Auth, token lifecycle, address validation, role checks, admin transitions, inventory validation, checkout/payment mocks, changed-payload replay rejection, and concurrent customer-request/refund-eligibility tests. |
| `npm run build` | **PASS** | Render-compatible Vite production build; main JS 456.45 kB (124.77 kB gzip), CSS 63.37 kB (11.65 kB gzip). |
| `npm run build:cloudflare` | **PASS** | Cloudflare Pages build; main JS 456.34 kB (124.70 kB gzip), CSS 63.37 kB (11.65 kB gzip). Root and legacy index artifacts and 13 asset files were present. |
| Cloudflare API routes | **PASS** | Generated `_routes.json` includes `/api`, `/api/*`, `/2427-COMFORTS/api`, and `/2427-COMFORTS/api/*`. No `_redirects` file was generated. |
| `npm audit` | **PASS — 0 vulnerabilities** | Dependency tree audited after upgrades to Mongoose 9.13.1 and React Router DOM 7.18.7 plus the `cross-spawn` override. |
| `git diff --check` | **PASS** | No whitespace errors; Git printed Windows line-ending normalization warnings only. |
| Mongoose 9 admin endpoint smoke | **PASS — 4/4** | After replacing deprecated `new: true` query options with `returnDocument: 'after'`, isolated admin login, product create/edit, and size inventory adjustment returned the expected updated documents. Final backend startup emitted no Mongoose deprecation warnings. |
| Isolated MongoDB replica set and backend | **PASS** | Temporary loopback-only MongoDB replica set `elanTestRs` on port 27018 and backend on port 5188; database `elan_release_test_run2`. Health returned HTTP 200 with `database: connected`. Port 27017 was not used for test writes. |
| Real HTTP integration runs | **PASS — 64 + 14 + 16 + 4 + 7 assertions** | Five successful local HTTP runs against isolated replica-set databases covered account registration/login/profile/address/logout, authorization, catalog/category/product operations, stock/history, cart/wishlist, server-calculated checkout, exact/mismatched idempotent replay, concurrent stock reservations, transaction rollback, payment failure/signature/webhook handling, concurrent customer requests, unpaid-refund rejection, and full/partial refund-event reconciliation. The 16-assertion refund run used locally signed fake webhook payloads and the final runs made zero provider calls. |
| Local Vite API proxy | **PASS after backend readiness — HTTP 200** | `http://127.0.0.1:5190/2427-COMFORTS/api/health` proxied to the local API and reported the isolated database connected. Vite logged transient `ECONNREFUSED 127.0.0.1:5188` for `/api/auth/me`, `/api/products`, and `/api/categories` while the frontend started before the backend; the proxy worked after backend startup. |
| Transaction rollback/concurrent reservations | **PASS — isolated integration** | A multi-item failed reservation left earlier stock unchanged; competing reservations produced one successful order and one HTTP 409; idempotent replay returned the existing order. |
| Refund reconciliation | **PASS — isolated integration** | Signed full refund event set `paymentStatus=refunded`; duplicate event was acknowledged idempotently; partial refund moved to `refund_required`; failed refund did not falsely mark an order refunded. Reserved stock remained reserved. No refund was initiated. |
| Automated payment/email tests | **PASS with mocks** | Unit tests used test-only signatures and mocked provider/email calls. They did not contact Razorpay or an email provider. |
| Email verification browser smoke | **PASS — local isolated fixture** | A fresh headless Edge context confirmed the one-time token once under React StrictMode, refreshed the auth context, and showed the isolated customer email on the Account page after internal navigation. No failed browser requests or runtime exceptions were observed. |
| Real Razorpay sandbox | **NOT RUN** | No owner-approved sandbox credentials or configured provider webhook were used. Local HMAC webhook requests are not a Razorpay sandbox test. |
| Payment/refund initiation | **NOT IMPLEMENTED / DISABLED** | Test-mode payment order preparation and reconciliation foundations exist, but no provider refund is created; live payments and commercial checkout remain disabled. |
| Responsive visual checks | **PASS — local only** | Edge headless/CDP screenshots were reviewed for homepage, policy, account, checkout, admin, and reset-password pages at mobile and desktop sizes. Homepage widths 320, 375, 390, 768, and 1440 CSS pixels showed no horizontal document overflow; reviewed screenshots had no broken images or runtime exceptions. The initial Vite proxy errors are recorded above and cleared after the backend became ready. The integrated browser tool could not connect, so these checks used local Edge/CDP instead. |
| Live Cloudflare/Render/domain/CORS checks | **NOT RUN** | No production or preview deployment, hosting setting, DNS, or environment variable was changed or tested in this execution. |
| Full authenticated customer/admin browser acceptance | **NOT RUN** | The focused verification smoke used an isolated local fixture only. No owner-approved browser account was available; full customer and admin acceptance remains unverified. |

The HTTP test fixtures and database were local and isolated. The backend used fake test-only secrets and did not call an external payment or email provider. No production database, account, inventory, order, DNS record, hosting configuration, or live payment was accessed or changed.

The two Vite build commands both clean/write `dist`; an initial parallel invocation produced a Windows `UNKNOWN: unlink` collision. Re-running Cloudflare and Render builds sequentially passed. Keep these build commands serial in release workflows.

## Local test configuration and environment template

The safe `.env.example` template contains placeholders only and is staged in the Git index; `.env` remains ignored. Copy the template to a local `.env` only for local development and replace placeholders with private values. Do not copy test values into a hosted environment without explicit approval.

```dotenv
EMAIL_VERIFICATION_REQUIRED=false
EMAIL_DELIVERY_URL=
EMAIL_DELIVERY_API_KEY=
EMAIL_FROM=
FRONTEND_ORIGIN=http://localhost:5173

COMMERCE_ENABLED=false
SHIPPING_FLAT_RATE=
TAX_RATE_BPS=
RAZORPAY_MODE=test
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
```

Setup notes:

- The email adapter sends `{ from, to, subject, text }` as JSON with the configured provider API key. Use an HTTPS endpoint in production and verify the provider request contract before enabling delivery.
- `FRONTEND_ORIGIN` must identify the approved storefront origin and, when needed, its path prefix. Action links preserve that configured path and use HashRouter routes.
- `SHIPPING_FLAT_RATE` is an integer INR amount. `TAX_RATE_BPS` is an integer basis-point rate from 0 to 10,000. Empty values do not enable checkout.
- Razorpay requires `RAZORPAY_MODE=test`, an `RAZORPAY_KEY_ID` beginning with `rzp_test_`, its matching test secret, and a webhook secret. Never set `RAZORPAY_MODE=live`; live key IDs are rejected by the integration.
- Configure Razorpay's webhook URL as the isolated backend's `/api/orders/webhooks/razorpay` endpoint and enable payment captured/failed and refund processed/failed events. Keep the webhook secret backend-only.
- `COMMERCE_ENABLED=true` is an explicit opt-in and should only be used after approving prices, shipping, tax, inventory, policies, and an isolated replica-set database. Do not enable it for the current 93-demo-product preview.

## Remaining blockers and required approvals

1. Owner approval of original product photography, AI-generated/concept/placeholder media, product names/descriptions/materials/size charts, prices, and publication status.
2. Confirmed inventory by product and size. Current demo content is not checkout eligible.
3. Legal business identity, reviewed legal text, privacy practices/retention, customer rights, contact details, and support response process.
4. Approved tax treatment, shipping fees/coverage/timelines/carrier, cancellation cutoff, return/exchange eligibility and hygiene rules, and refund timing.
5. Approved email provider, sender identity, endpoint contract, and verification/reset/shipping template review.
6. Owner-approved sandbox credentials, Razorpay dashboard/webhook configuration, and provider sandbox testing. Local test-mode HTTP simulation did not prove provider connectivity.
7. Provider refund initiation and duplicate-refund protection are not implemented. Refund events can be reconciled, but no refund is issued; retain manual finance review until an approved provider workflow is added.
8. Approved test accounts and client acceptance of customer/admin journeys in a browser. Local API fixtures are not a substitute for owner acceptance.
9. Courier/tracking integration is not implemented. Tracking references are entered by an authorized admin and may be emailed through the configured notification provider.
10. Production review of replica-set support, trusted-proxy/rate-limit behavior, CORS/cookie settings, monitoring, backups, incident response, and rollback.

## Files changed in the working tree

Application, test, and documentation files listed by the current worktree:

- `.gitignore`
- `index.html`
- `package.json`
- `package-lock.json`
- `public/robots.txt`
- `public/sitemap.xml`
- `server/index.ts`
- `server/models/AccountToken.ts`
- `server/models/Order.ts`
- `server/models/PaymentEvent.ts`
- `server/models/User.ts`
- `server/routes/adminRoutes.ts`
- `server/routes/authRoutes.ts`
- `server/routes/orderRoutes.ts`
- `server/security/razorpay.ts`
- `server/services/notifications.ts`
- `server/services/razorpayClient.ts`
- `server/tests/api.test.ts`
- `server/tests/auth.test.ts`
- `server/tests/order.test.ts`
- `src/components/home/Hero.tsx`
- `src/App.tsx`
- `src/components/admin/AdminCatalogManager.tsx`
- `src/components/overlays/AuthModal.tsx`
- `src/context/AuthContext.tsx`
- `src/lib/api.ts`
- `src/pages/AboutPage.tsx`
- `src/pages/AccountPage.tsx`
- `src/pages/AdminPage.tsx`
- `src/pages/AuthActionPage.tsx`
- `src/pages/CheckoutPage.tsx`
- `src/pages/ContactPage.tsx`
- `PRODUCTION-READINESS.md`
- `.env.example` (safe placeholders only)

The pre-existing unrelated `PREVIEW-HOSTING.md`, `STATIC-HOSTING.md`, and `vercel.json` were left untouched. No production data change, secret change, or hosting/DNS setting change was made.

## Safe deployment and rollback checklist

Before any later release:

1. Obtain owner approval for product content, verified size inventory, legal/policy text, tax/shipping rules, support contact, email delivery, and any sandbox testing.
2. Keep `COMMERCE_ENABLED=false` and all live payment credentials unset. Configure only approved test-mode values in a non-production environment.
3. Use a replica-set-capable isolated database; verify backups, CORS/cookie origins, rate limits, email delivery, and webhook configuration before testing.
4. Review the final diff, ensure no `.env` or credential is staged, run typecheck/tests/audit/both builds, then deploy only with explicit approval.
5. After an approved deployment, smoke-test health, root and legacy storefront paths, both API prefixes, catalog, and the approved test flows. Monitor errors and payment/order reconciliation.

If a release causes errors, stop checkout first by disabling the commerce feature flag, then use the hosting provider's approved rollback procedure to restore the previously verified deployment. Confirm health, API proxying, and storefront paths after rollback. Do not delete orders or manually alter inventory/payment records to repair a deployment; reconcile those through an owner-approved operational procedure.

## Launch decision

**NOT READY FOR CLIENT COMMERCIAL LAUNCH.** Local implementation and isolated replica-set HTTP verification passed, but owner approvals, real provider sandbox testing, refund initiation, browser acceptance, production configuration review, and deployment verification remain outstanding. Keep this release as a demo preview; do not enable commercial checkout or live payments.
