# CreatorVex AI Video Ads

Multi-store MVP of an embedded Shopify app. Select a product, analyze photos with OpenAI Vision, choose one of four concepts, generate a production prompt, then submit a five-second vertical reference-to-video request to Higgsfield. No avatars. Polling, video preview, history and per-shop limits included.

## Setup

1. Create a dedicated Supabase project. Run db/schema.sql in its SQL editor. Configure DATABASE_URL using its Postgres session pooler connection string with appropriate TLS verification; use backend-only credentials. Do not use existing production databases. Schema is intentionally not exposed to the browser. The initial pilot assumes a backend role authorized to access this schema with RLS bypass (e.g. project postgres); replace with a dedicated narrowly privileged server role before release.
2. Create a public-distribution app in Shopify Dev Dashboard; use managed installation and read_products only. Copy shopify.app.example.toml to shopify.app.toml and replace the client ID and application URL. Set the same embedded URL, redirect URL and mandatory webhook subscriptions in Dev Dashboard or deploy the TOML with Shopify CLI.
3. Copy .env.example to .env locally. Configure Shopify client ID/secret, OpenAI key, HF_KEY (full copied Higgsfield API credential, no Key prefix), database URL . No secrets in Git. For Render set these as service environment variables. Set daily limits conservatively. Every shop with a valid Shopify installation and authenticated session can use the app. No shop allowlist is required. Global rolling 24-hour defaults are 30 video submissions and 200 concept requests, in addition to the per-shop limits; configure GLOBAL_DAILY_VIDEO_LIMIT and GLOBAL_DAILY_CONCEPT_LIMIT before public release.
4. npm install; npm run check; npm test; npm start. Install in your development store and open from Shopify Admin. Configure the app's Admin API IP allowlist using actual deployment outbound IP addresses if required.
5. For Render use the included render.yaml blueprint or a Node web service with npm install and npm start. The /health endpoint checks database schema availability. Configure HTTPS and credentials before deployment.

## Implemented
- Signed Shopify ID tokens, token exchange for online access token, server-side Admin GraphQL catalog search/pagination.
- Four structured concepts based on product metadata and up to three Shopify CDN photos. Selected concept is loaded server-side by authenticated shop, not trusted from browser.
- Seedance 2.5 reference-to-video, 720p, 9:16, 5 seconds, audio enabled. Requests are asynchronous. Status is automatically polled while studio/history is open.
- Supabase Postgres history, tenant-scoped queries, atomic per-shop and global 24-hour quota reservation and per-request idempotency.
- Shopify HMAC webhook verification; shop/redact deletes local product history. No customer data or order scopes.
- Responsive embedded studio, status, errors, preview and open/download link.

## Pilot limitations / release blockers
No credentials or live resources are included. Run end-to-end Shopify, OpenAI, Higgsfield and database tests before distributing publicly. npm dependency lockfile must be generated and committed after install. Provider output links are retained as returned and may expire; production needs private persistent media storage, signed links, retention/deletion policy and provider-side deletion process. No automatic retries of ambiguous charged submissions; reconcile with provider dashboard. No background worker, billing, credits, moderation review, final product accuracy QC, overlays/music editor, or guarantee of perfect product/logo fidelity. Add production throttling, operational monitoring, privacy/terms, billing and a complete app review checklist. Verify provider model availability, pricing and output dimensions in the actual account before public launch. No publication or paid generation is performed by installing this code.

## API references
- https://shopify.dev/docs/apps/build/authentication-authorization/implement-token-exchange
- https://open.higgsfield.ai/models/bytedance/seedance-2.5/reference-to-video/api-reference
- https://open.higgsfield.ai/quick-start
- https://platform.openai.com/docs/guides/structured-outputs

## Multi-model generation and product gallery
Apply db/video_settings.sql to existing database before deploy. Model and duration validation are server-side. The catalog offers Wan 3.0 Prime, Kling 3.0 Turbo, Kling 4.0 and Seedance 2.5; Turbo inherits source framing. Published starting rates are informational, not merchant billing or guaranteed actual costs. Global weighted generation allowance defaults to 120 units per 24 hours (5s Wan=1, Turbo=2, Kling4=3, Seedance=4). For product gallery publishing release an app version with read_products,write_products,write_files and approve updated permissions in the merchant store. Merchant explicitly confirms upload. Shopify staged upload, fileCreate, fileStatus, fileUpdate referencesToAdd; no replacement of existing media. Maximum staged source 40 MiB, MP4 only. Provider URLs may expire; unknown file creation or linking requires manual reconciliation. No real generation or gallery publication is performed by deployment.

## Optional storefront Video Showcase

Each completed creation can be added to the original gallery as before, or independently published via Manage video showcase. Choose swipe carousel, grid, featured video or story circles. The layout applies per product; add up to 12 videos and remove individually without deleting Shopify Files or gallery media. Only explicitly approved files are listed in the app-owned product metafield. Shopify hosts playable MP4s and posters; no provider URLs or tokens are exposed. No automatic playback or background video download; the player opens on click. The optional product-options button returns shoppers to the native product form rather than guessing a variant.

To enable: copy the example TOML using actual app credentials and URL (never commit secrets), register/release the new theme app extension with Shopify CLI, then add CreatorVex Video Showcase once per compatible product template using Online Store > Themes > Customize > Add block (Apps). Save the theme only after previewing. Existing scopes read_products, write_products, write_files are sufficient; approve if not granted. No database migration is required beyond the existing video_settings.sql. The block remains empty on products without selected videos. Test with a development store, several products, mobile and desktop, video removal, concurrent writes, variants and theme compatibility before release. No storefront changes occur merely by merging this source. Analytics and direct cart integration are not included.

## Credit wallet pilot
Apply db/credits.sql before deploy. On first authenticated app launch, fetch verified Shopify shop ID, domain, name and owner email, register a wallet, and grant exactly 10 welcome credits. Existing stores also receive this initial grant on first opening the updated app. Each supported model costs one credit per requested video second (5/10/15); indicative retail denomination is USD 0.20 per credit, no payment collection. Debits and job creation are atomic, with an idempotent ledger. Prompt generation failure before submitting to the video provider is refundable; ambiguous submissions and provider-side failures require cost reconciliation. No monthly replenishment or purchase/subscription flow yet. Uninstall retains wallet until the required shop/redact erasure, which removes wallet and ledger; a reinstall after erasure may get a fresh grant. No customer/order data is requested. Do not treat installation tracking as exact install event tracking: registration occurs on first authenticated app open.
