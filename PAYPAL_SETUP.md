# PayPal setup for Folio

This integration adds PayPal as an optional checkout provider. ToyyibPay remains the Malaysia payment option. No paid SDK, hosting service, or monthly PayPal platform fee is required; PayPal transaction and currency-conversion fees still apply.

## PayPal Developer setup

Create and maintain separate Sandbox and Live resources for the Folio business account.

For EACH environment:
1. Create a PayPal REST app and keep its Client ID and Secret private.
2. Create a Product named `Folio Premium`.
3. Create two ACTIVE subscription plans, each billing every 30 days:
   - Malaysia: **MYR 9.90** (currency MYR).
   - International: **USD 2.90** (currency USD).
   Both must be recurring subscription plans, not one-time checkout plans.
4. Create a webhook with URL:
   `https://folio.hellogomogie.com/api/billing/paypal/webhook`
5. Subscribe to all event types:
   - `PAYMENT.SALE.COMPLETED`
   - `BILLING.SUBSCRIPTION.ACTIVATED`
   - `BILLING.SUBSCRIPTION.UPDATED`
   - `BILLING.SUBSCRIPTION.CANCELLED`
   - `BILLING.SUBSCRIPTION.SUSPENDED`
   - `BILLING.SUBSCRIPTION.EXPIRED`
6. Record the environment's webhook ID and both plan IDs.

## Cloudflare Worker variables and secrets

Configure these on the `folio-api` Worker. Never commit credentials or paste secrets into chat.

- `PAYPAL_MODE=sandbox` or `live` (must match the app, plans and webhook).
- `PAYPAL_CLIENT_ID` (secret; environment-specific).
- `PAYPAL_CLIENT_SECRET` (secret; environment-specific).
- `PAYPAL_PLAN_ID_MYR` (plain variable; MYR 9.90 plan ID for the selected environment).
- `PAYPAL_PLAN_ID_USD` (plain variable; USD 2.90 plan ID for the selected environment).
- `PAYPAL_WEBHOOK_ID` (plain variable; webhook ID for the selected environment).

Do not rely on the legacy `PAYPAL_PLAN_ID` fallback for a new setup. Never mix Sandbox credentials, plan IDs or webhook IDs with Live resources.

### Sandbox-to-Live cutover checklist

- Confirm both Live plans are ACTIVE and have the correct currency and 30-day billing cycle.
- Confirm the Live webhook is registered with all six event types.
- Set the Live Client ID, Client Secret, MYR Plan ID, USD Plan ID and Webhook ID together.
- Change `PAYPAL_MODE` to `live` only after all Live values are ready.
- Run a controlled low-value real transaction in each currency and verify the signed webhook, payment row, Premium activation and return flow.
- Keep existing paid access intact; do not delete or rewrite existing subscription records.

## Payment safety

- Folio activates Premium only after a cryptographically verified PayPal webhook reports a completed sale for USD 2.90 linked to the stored subscription.
- A browser return/approval redirect does not activate Premium.
- Duplicate sale notifications are idempotent.
- Cancellation, suspension and expiry update the stored PayPal subscription status. Existing paid access remains valid until its current 30-day expiry.
- Never paste PayPal secrets into GitHub, chat, source files or browser code.
