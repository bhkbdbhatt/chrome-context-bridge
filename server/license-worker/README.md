# ContextBridge license service (Cloudflare Worker + KV)

This Worker verifies Razorpay payments and issues/revokes ContextBridge Pro
license keys. It is the only backend in the project. It stores payment metadata
and a **hashed** license key; it never stores profiles, workspaces, prompts, or
chat transcripts.

## Why a Worker is required

Razorpay embedded Checkout.js cannot run under the extension's MV3 CSP, and the
Razorpay `key_secret` must never ship inside the extension. The extension opens a
hosted Payment Link in a new tab. Razorpay redirects to this Worker, which
verifies the signature, confirms the payment with Razorpay's API, and shows the
license key once.

```text
Extension -> Razorpay Payment Link (new tab)
Razorpay  -> /razorpay/success or /razorpay/webhook
Worker    -> Razorpay API (confirm captured INR payment)
Worker    -> KV (hashed key + payment record)
User      -> pastes key into extension
Extension -> POST /license/verify -> isPro
```

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Liveness check |
| `POST` | `/razorpay/webhook` | Verify `X-Razorpay-Signature`, issue on paid/captured, revoke on refund |
| `GET` | `/razorpay/success` | Verify the Payment Link callback signature and show the key once |
| `POST` | `/license/verify` | Hash the key, return `{valid, message}`, rate-limited |

## Setup

1. Create a Cloudflare account and install Wrangler.
2. Create a KV namespace:

   ```powershell
   wrangler kv namespace create LICENSES
   wrangler kv namespace create LICENSES --preview
   ```

3. Put the returned IDs into `wrangler.toml`.
4. Set secrets (never commit these):

   ```powershell
   wrangler secret put RAZORPAY_KEY_ID
   wrangler secret put RAZORPAY_KEY_SECRET
   wrangler secret put RAZORPAY_WEBHOOK_SECRET
   wrangler secret put LICENSE_ENCRYPTION_KEY
   wrangler secret put LICENSE_PEPPER
   wrangler secret put PAYMENT_LINK_ID
   ```

   Generate `LICENSE_ENCRYPTION_KEY` as 32 random bytes, base64 encoded:

   ```powershell
   $bytes = New-Object byte[] 32
   [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
   [Convert]::ToBase64String($bytes)
   ```

   Generate `LICENSE_PEPPER` as a long random string. If you rotate the pepper,
   existing hashes stop verifying. Do not rotate it without a migration.

5. Deploy:

   ```powershell
   wrangler deploy
   ```

6. In Razorpay Dashboard:
   - Create a Payment Link for the chosen price.
   - Set the success/callback URL to
     `https://<worker-host>/razorpay/success`.
   - Add a webhook to `https://<worker-host>/razorpay/webhook` with
     `payment_link.paid`, `payment.captured`, `refund.created`, and
     `refund.processed`.
   - Copy the webhook secret into `RAZORPAY_WEBHOOK_SECRET`.
   - Put the Payment Link id into `PAYMENT_LINK_ID` (recommended).

7. Set `RAZORPAY_PAYMENT_LINK` and `LICENSE_SERVICE_URL` in `config.js`, then
   reload the extension.

## Local test

```powershell
wrangler dev
```

Use Razorpay **test mode** first. A test payment must:

- issue a key on `/razorpay/success`;
- verify through `POST /license/verify` and unlock Pro;
- revoke after a test refund webhook;
- reject a replayed webhook (idempotency key);
- reject an invalid signature, a non-INR payment, and a payment below
  `EXPECTED_AMOUNT_PAISE`.

Do not switch the extension to live Razorpay until all of the above pass.

## Security rules

- `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` exist only as Worker
  secrets. They must never appear in `config.js`, `popup.js`, `content.js`, the
  website, or any committed file.
- The license key is stored as a SHA-256 hash. The plaintext key is encrypted
  with AES-GCM only so the success page can show it once; it is never logged.
- Webhook and Payment Link signatures are compared in constant time.
- Webhook processing is idempotent by `X-Razorpay-Event-Id` / event body hash.
- `/license/verify` is rate-limited in KV. This is a best-effort limit, not a
  replacement for Cloudflare's WAF.
- CORS defaults to `*` only for local setup. Set `ALLOWED_ORIGINS` to the
  extension origin (`chrome-extension://<id>`) and the website origin in
  production.
- KV holds no chat content and no profile data.

## Known limitations

- A lost success page can be recovered only by contacting support; the key is
  shown once. The webhook still issues it so the purchase is not lost.
- Revocation depends on webhook delivery. If a webhook is missed, run the
  refund event again from the Razorpay dashboard or add a scheduled reconciler.
- KV is eventually consistent. A key may take a few seconds to verify after
  purchase.
- This Worker does not send email. Add email delivery only if the support burden
  justifies it.
