# Folio by GomoGie

Automatic CV-to-digital-portfolio platform.

## Official Folio contact

**Folio official email:** [folio@hellogomogie.com](mailto:folio@hellogomogie.com)

Use this address for Folio account communications, email verification, password recovery, Premium and payment enquiries, and general customer support. Transactional messages are sent with the display name **Folio**.

## Product promise

**Upload one CV. Get a professional digital portfolio automatically.**

A user uploads a CV (PDF or DOCX). Folio extracts supported information, generates structured portfolio content, selects a suitable premium template, renders a responsive portfolio, and publishes it at:

`https://folio.hellogomogie.com/{username}`

## Core user experience

1. Upload CV.
2. Extract profile, career history, education, skills, projects, credentials, and contact details.
3. Generate polished portfolio copy grounded in the uploaded CV.
4. Select the most suitable premium template automatically.
5. Render desktop and mobile layouts.
6. Publish and assign a unique username URL.
7. Allow the user to edit or replace the CV later.

The default path should require no manual form-filling or template selection. Editing remains optional.

## Initial template families

- **Executive** — leadership, management, corporate professionals.
- **Creative** — designers, architects, artists, and visual practitioners.
- **Developer** — software, technology, and engineering profiles.
- **Professional** — consultants, freelancers, and specialists.

Templates share one content schema and rendering contract so users can switch designs without re-uploading their CV.

## Product principles

- CV is the source of truth. Do not invent roles, dates, credentials, project values, achievements, or outcomes.
- Keep the original CV private. Never expose it on the public portfolio.
- Do not render empty sections.
- Preserve source wording and flag internally any ambiguous or conflicting extracted facts for controlled handling.
- Public portfolios are responsive, accessible, fast, and SEO-friendly.
- Keep the upload-to-publish journey simple and automatic.

## Proposed architecture

- Frontend: React + TypeScript.
- Edge/API: Cloudflare Workers.
- Database: Cloudflare D1.
- File and image storage: Cloudflare R2.
- Portfolio URLs: path-based routing at `folio.hellogomogie.com/{username}`.
- CV parsing and portfolio publishing are handled through the application workflow.

## Initial delivery milestones

1. Foundation and design system.
2. CV upload and text extraction for PDF/DOCX.
3. Structured CV parser and validation.
4. Shared portfolio content schema.
5. Four premium responsive templates.
6. Automatic template selection and rendering.
7. Publishing, username routing, and SEO metadata.
8. End-to-end test using the supplied Executive CV 2026.

## Repository conventions

- `main` is the source of truth.
- Keep implementation changes focused and tested.
- Fix root causes rather than layering patches.
- Never commit uploaded CVs, secrets, API keys, or private user data.

## Free and Subscription access

- Folio has exactly two access types: **Free** and **Subscription**.
- **Free:** upload a CV, generate a portfolio, publish it, and view/share the public URL. Public viewing does not require an account or an active subscription.
- **Subscription:** an account with an active subscription is required to edit/update a published portfolio and save it as PDF.
- The subscription costs RM9.90 for 30 days. Renewal is manual; access is extended only after the server verifies a successful payment.
- Published portfolios remain publicly viewable and shareable for free, including after a subscription expires.
- Portfolio updates are ownership-protected and require an active subscription. Anonymous first publication returns a private claim token which the browser stores locally; the token is never embedded in the public portfolio.

### ToyyibPay configuration

The default gateway URL is the ToyyibPay sandbox (https://dev.toyyibpay.com). Add the following as Cloudflare Worker secrets, never as source-code values:

    npx wrangler secret put TOYYIBPAY_SECRET_KEY
    npx wrangler secret put TOYYIBPAY_CATEGORY_CODE

Keep the sandbox URL for testing. After successful end-to-end sandbox tests, change TOYYIBPAY_BASE_URL in wrangler.toml to https://toyyibpay.com for production. The Worker creates bills server-side and verifies the callback signature and transaction status with ToyyibPay before activating Premium.

### Account email delivery

Email verification is required before an account can sign in. Verification links expire after 24 hours. Password reset links expire after one hour, are single-use, and revoke all existing sessions after the password changes. Verification and reset email requests are throttled per email address and client IP.

Transactional email is sent through Resend from the Cloudflare Worker. The configured sender is `Folio <folio@hellogomogie.com>`, defined as `EMAIL_FROM` in `wrangler.toml`. The `hellogomogie.com` domain must be verified in Resend and the sender address must be permitted by the provider before delivery will work.

Configure the Resend API key as a Cloudflare Worker secret:

    npx wrangler secret put RESEND_API_KEY

Do not put the Resend API key in source control or the browser. Without a valid `RESEND_API_KEY` and verified sender domain, verification and password recovery emails cannot be delivered.


## Google and Facebook sign-in

Folio supports Google and Facebook OAuth alongside email/password accounts. Configure these secrets on the production Cloudflare Worker (`folio-api`):

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `FACEBOOK_APP_ID`
- `FACEBOOK_APP_SECRET`

Register these exact OAuth callback URLs with the providers:

- Google: `https://folio.hellogomogie.com/api/auth/oauth/google/callback`
- Facebook: `https://folio.hellogomogie.com/api/auth/oauth/facebook/callback`

The Worker uses state validation, Google PKCE and nonce validation, server-side provider token validation, one-time OAuth state records, and HttpOnly session cookies. OAuth identities are linked to existing Folio accounts by the provider-returned email; Google email verification is explicitly checked. Facebook must return an email address. Existing email/password login remains available.
