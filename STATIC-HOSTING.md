# Independent static frontend hosting

## Current architecture and cold start

The existing Render service `2427-elan-client-preview` is a **Free Node.js web service** in the Singapore region (`render.yaml`). It builds the Vite client and starts the Express server in the same service. Express serves both the static client at `/2427-COMFORTS/` and the API at `/api` and `/2427-COMFORTS/api`; MongoDB-backed API requests therefore share the web service's lifecycle.

The Render dashboard currently identifies the instance as **Free** and warns: “Your free instance will spin down with inactivity, which can delay requests by 50 seconds or more.” Render documents that a free web service spins down after 15 minutes without inbound traffic and takes about a minute to start again. The first request can show Render's service-waking page.

Serving the client from a static-host CDN avoids waiting for the Render service to return the initial HTML, JavaScript, CSS, and product images. It does **not** keep the Express API or MongoDB connection warm. API-backed product data, account actions, cart/wishlist synchronization, and other API-dependent operations may still wait while Render wakes. No keep-alive traffic is configured or recommended.

## Prepared provider configuration

`vercel.json` prepares a Vercel static deployment:

- Keep Vite's existing `/2427-COMFORTS/` base path and HashRouter routes.
- Publish the existing `dist` build as static files.
- Route base-path assets to the build output.
- Proxy `/2427-COMFORTS/api/*` to the existing Render API, so the browser uses a same-origin relative URL. Do not set `VITE_API_BASE_URL` to the cross-origin Render hostname; the proxy preserves the app's relative API prefix and avoids relying on cross-site `SameSite=Lax` session cookies.
- Preserve the current Render service as the backend and fallback.

The proxy upstream is the existing preview API, not a new production backend. The Vercel external rewrite uses a fixed upstream; it is not an open proxy. This configuration does not provision an account, change the existing Render service, or publish a site.

Netlify is not prepared here: its documented 26-second proxy timeout is shorter than Render's documented cold-start time, so API requests could time out while the free backend is waking.

## Required configuration before activation

1. The owner authorizes Vercel, chooses the intended repository and branch, and chooses whether to use the provider URL or an owner-controlled custom domain. Vercel is the prepared option; Netlify is not recommended with the current free Render backend because its documented proxy timeout can be shorter than a cold start.
2. Connect the repository root, use the Vite preset (or Other), build command `npm run build`, and output directory `dist`. The existing `vercel.json` retains the `/2427-COMFORTS/` site path and supplies the static and API rewrites.
3. Keep `VITE_API_BASE_URL` unset/blank. Set no database, JWT, payment, or other server secrets in the static-host environment. The frontend only needs public build-time configuration; this setup has none.
4. After the provider assigns the final frontend origin (scheme and hostname, no path or trailing slash), the owner must add that exact origin to `CLIENT_ORIGINS` on the **existing Render backend**, retaining its existing allowed origin(s). Do not use a wildcard. This is required by the backend CORS and cookie-authenticated write-origin checks. Redeploy/restart the backend only after this owner-approved environment change.
5. Test the final origin through a Vercel preview deployment before sharing it: the home page and assets should be served by its CDN; `/2427-COMFORTS/api/health`, products, categories, and product detail should reach the existing backend. Verify session cookies and authenticated behavior only with an owner-approved test account. Do not create a customer or write to the live/demo database as part of this setup. Vercel's rewrite-to-Render path must be measured during an actual Render cold start before it is relied on for API operations.
6. Only after owner acceptance should the provider's URL or custom-domain DNS be shared as the client-facing URL. Keep the existing Render URL available as fallback.

The backend's `CLIENT_ORIGINS` is an environment setting; no CORS broadening, auth-cookie weakening, database change, checkout change, or secret is included in this repository preparation.

## Costs and service limits

No hosting account, paid service, or deployment was created by this preparation. Vercel currently lists Hobby at $0 and Pro at $20/month; Hobby is intended for personal, non-commercial use, so a client-facing commercial storefront may require Pro or another eligible plan. Confirm current pricing and terms before activation. Render's existing Free backend remains subject to its own sleep and usage limits. MongoDB costs/limits are separate.

## References

- [Render free instance limitations](https://render.com/docs/free)
- [Vite static deployment](https://vite.dev/guide/static-deploy.html)
- [Vercel Vite deployment](https://vercel.com/docs/frameworks/frontend/vite)
- [Vercel external rewrites](https://vercel.com/docs/routing/rewrites)
- [Vercel pricing](https://vercel.com/pricing)
- [Vercel Hobby fair use](https://vercel.com/docs/limits/fair-use-guidelines)
- [Netlify proxy timeout and rewrites](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/)
