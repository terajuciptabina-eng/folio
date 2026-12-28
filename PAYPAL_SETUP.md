# PayPal setup for Folio

This integration adds PayPal as an optional checkout provider. ToyyibPay remains the Malaysia payment option. No paid SDK, hosting service, or monthly PayPal platform fee is required; PayPal transaction and currency-conversion fees still apply.

## PayPal Developer setup

1. Sign in to the PayPal Developer Dashboard and create a REST app for the Folio business account.
2. Start in Sandbox. Copy the app Client ID and Secret into Cloudflare Worker secrets (never commit them).
3. Create a Product named `Folio Premium`.
4. Create an ACTIVE subscription Plan priced at **MYR 9.90 every 30 days** (billing cycle interval unit `DAY`, interval count `30`). Do not use a one-time plan.
5. Add a webhook with URL:
   `https://folio.hellogomogie.com/api/billing/paypal/webhook`
6. Subscribe to these event types:
   - `PAYMENT.SALE.COMPLETED`
   - `BILLING.SUBSCRIPTION.ACTIVATED`
   - `BILLING.SUBSCRIPTION.UPDATED`
   - `BILLING.SUBSCRIPTION.CANCELLED`
   - `BILLING.SUBSCRIPTION.SUSPENDED`
   - `BILLING.SUBSCRIPTION.EXPIRED`
7. Save the webhook ID and the plan ID.

## Cloudflare Worker secrets / variables

Set these on the `folio-api` Worker:

- `PAYPAL_MODE=sandbox` (plain variable; change to `live` only after sandbox tests pass)
- `PAYPAL_CLIENT_ID` (secret)
- `PAYPAL_CLIENT_SECRET` (secret)
- `PAYPAL_PLAN_ID` (plain variable)
- `PAYPAL_WEBHOOK_ID` (plain variable)

Use the Sandbox app, plan and webhook IDs together in Sandbox. For Live, create a separate Live app, product/plan and webhook, then replace the corresponding values and set `PAYPAL_MODE=live`.

## Payment safety

- Folio activates Premium only after a cryptographically verified PayPal webhook reports a completed sale for MYR 9.90 linked to the stored subscription.
- A browser return/approval redirect does not activate Premium.
- Duplicate sale notifications are idempotent.
- Cancellation, suspension and expiry update the stored PayPal subscription status. Existing paid access remains valid until its current 30-day expiry.
- Never paste PayPal secrets into GitHub, chat, source files or browser code.
