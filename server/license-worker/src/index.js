/**
 * ContextBridge AI - Razorpay license service
 *
 * Cloudflare Worker + KV. Deploy this separately from the extension.
 *
 * Required bindings/secrets:
 *   LICENSES                    KV namespace
 *   RAZORPAY_KEY_ID             Razorpay key id
 *   RAZORPAY_KEY_SECRET         Razorpay key secret (server only)
 *   RAZORPAY_WEBHOOK_SECRET     Webhook secret configured in Razorpay
 *   LICENSE_ENCRYPTION_KEY      32 random bytes, base64 encoded
 *
 * Optional:
 *   LICENSE_PEPPER              extra secret mixed into the license hash
 *   EXPECTED_AMOUNT_PAISE       defaults to 100 (₹1)
 *   PAYMENT_LINK_ID             pin the service to one Payment Link
 *   ALLOWED_ORIGINS             comma-separated; defaults to *
 *   RAZORPAY_API_BASE           defaults to https://api.razorpay.com/v1
 */

import {
  assertNonEmpty,
  bytesToBase64,
  corsHeaders,
  decryptText,
  encryptText,
  escapeHtml,
  eventStorageKey,
  generateLicenseKey,
  hashLicenseKey,
  isAcceptedPayment,
  isValidLicenseKey,
  licenseStorageKey,
  normalizeLicenseKey,
  parseAllowedOrigins,
  paymentStorageKey,
  sha256Hex,
  verifyPaymentLinkSignature,
  verifyWebhookSignature
} from "./core.js";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
};
const MAX_BODY_BYTES = 16 * 1024;
const RATE_LIMIT_PER_MINUTE = 30;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const cors = corsHeaders(origin, allowedOrigins);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return json({ ok: true, service: "contextbridge-license", time: new Date().toISOString() }, 200, cors);
      }

      if (request.method === "POST" && url.pathname === "/razorpay/webhook") {
        return await handleWebhook(request, env, cors, ctx);
      }

      if (request.method === "GET" && url.pathname === "/razorpay/success") {
        return await handleSuccess(url, env);
      }

      if (request.method === "POST" && url.pathname === "/license/verify") {
        return await handleVerify(request, env, cors);
      }

      return json({ valid: false, message: "Not found." }, 404, cors);
    } catch (error) {
      console.error("[license-worker] Unhandled error:", error && error.message ? error.message : error);
      return json({ valid: false, message: "The license service had an error. Please try again." }, 500, cors);
    }
  }
};

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({}, JSON_HEADERS, extraHeaders || {})
  });
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new Error("Request body is too large.");
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error("Request body must be valid JSON.");
  }
}

async function handleVerify(request, env, cors) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = Math.floor(Date.now() / 60000);
  const rateKey = "rate:" + ip + ":" + bucket;
  const current = Number(await env.LICENSES.get(rateKey)) || 0;

  if (current >= RATE_LIMIT_PER_MINUTE) {
    return json({ valid: false, message: "Too many attempts. Please wait a minute and try again." }, 429, cors);
  }
  await env.LICENSES.put(rateKey, String(current + 1), { expirationTtl: 120 });

  const body = await readJson(request);
  const key = normalizeLicenseKey(body.key);

  if (!isValidLicenseKey(key)) {
    return json({ valid: false, message: "That license key format is not valid." }, 400, cors);
  }

  const hash = await hashLicenseKey(key, env.LICENSE_PEPPER);
  const record = await env.LICENSES.get(licenseStorageKey(hash), "json");

  if (!record) {
    return json({ valid: false, message: "This license key was not found." }, 404, cors);
  }

  if (record.status !== "active") {
    return json({ valid: false, message: "This license has been revoked or refunded." }, 403, cors);
  }

  return json({
    valid: true,
    message: "Purchase verified. Pro unlocked.",
    license: {
      createdAt: record.createdAt || null,
      status: record.status
    }
  }, 200, cors);
}

async function handleWebhook(request, env, cors, ctx) {
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return json({ ok: false, message: "Webhook body is too large." }, 413, cors);
  }

  const signature = request.headers.get("X-Razorpay-Signature");
  const secret = assertNonEmpty(env.RAZORPAY_WEBHOOK_SECRET, "RAZORPAY_WEBHOOK_SECRET");
  const validSignature = await verifyWebhookSignature(rawBody, signature, secret);

  if (!validSignature) {
    return json({ ok: false, message: "Invalid webhook signature." }, 401, cors);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch (error) {
    return json({ ok: false, message: "Webhook body must be valid JSON." }, 400, cors);
  }

  const eventName = String(event.event || "");
  const eventId = request.headers.get("X-Razorpay-Event-Id") ||
    event.event_id ||
    await sha256Hex(eventName + ":" + rawBody);
  const dedupeKey = eventStorageKey(eventId);
  const alreadyProcessed = await env.LICENSES.get(dedupeKey);

  if (alreadyProcessed) {
    return json({ ok: true, duplicate: true }, 200, cors);
  }

  let result = { ok: true, handled: eventName };

  if (eventName === "payment_link.paid") {
    result = await handlePaymentLinkPaid(env, event, ctx);
  } else if (eventName === "payment.captured") {
    result = await handlePaymentCaptured(env, event, ctx);
  } else if (eventName === "refund.created" || eventName === "refund.processed") {
    result = await handleRefund(env, event, ctx);
  } else if (eventName === "payment.failed") {
    result = { ok: true, handled: "payment.failed" };
  }

  if (result.ok !== false) {
    await env.LICENSES.put(dedupeKey, JSON.stringify({ event: eventName, at: Date.now() }), {
      expirationTtl: 60 * 60 * 24 * 7
    });
  }

  return json(result, result.ok === false ? 400 : 200, cors);
}

async function handlePaymentLinkPaid(env, event, ctx) {
  const payload = event.payload || {};
  const link = payload.payment_link && payload.payment_link.entity;
  const payment = payload.payment && payload.payment.entity;

  if (!link || !payment) {
    return { ok: false, message: "payment_link.paid is missing the payment link or payment." };
  }

  return issueForPayment(env, payment, {
    paymentLinkId: link.id,
    source: "payment_link.paid",
    ctx
  });
}

async function handlePaymentCaptured(env, event, ctx) {
  const payload = event.payload || {};
  const payment = payload.payment && payload.payment.entity;
  if (!payment) {
    return { ok: false, message: "payment.captured is missing the payment." };
  }

  const linkId = payment.payment_link_id || (payment.notes && payment.notes.payment_link_id) || "";
  if (!linkId && env.PAYMENT_LINK_ID) {
    return { ok: false, message: "payment.captured has no payment link id." };
  }

  return issueForPayment(env, payment, {
    paymentLinkId: linkId,
    source: "payment.captured",
    ctx
  });
}

async function issueForPayment(env, payment, options) {
  const settings = readSettings(env);
  const expectedLinkId = settings.paymentLinkId;
  const suppliedLinkId = String(options.paymentLinkId || "");

  if (expectedLinkId && suppliedLinkId && expectedLinkId !== suppliedLinkId) {
    return { ok: false, message: "Payment does not belong to the configured Payment Link." };
  }

  if (!isAcceptedPayment(payment, settings.expectedAmountPaise)) {
    return { ok: false, message: "Payment is not a captured INR payment for the expected amount." };
  }

  const result = await issueLicense(env, payment, options.source || "webhook");
  return { ok: true, created: result.created, paymentId: payment.id };
}

async function handleRefund(env, event, ctx) {
  const payload = event.payload || {};
  const refund = payload.refund && payload.refund.entity;
  if (!refund) {
    return { ok: false, message: "Refund event is missing the refund." };
  }

  const paymentId = refund.payment_id;
  if (!paymentId) {
    return { ok: false, message: "Refund event is missing the payment id." };
  }

  await revokeLicense(env, paymentId, "refund", ctx);
  return { ok: true, revoked: true, paymentId };
}

async function issueLicense(env, payment, source) {
  const paymentKey = paymentStorageKey(payment.id);
  const existing = await env.LICENSES.get(paymentKey, "json");

  if (existing) {
    if (existing.status === "revoked") {
      return { created: false, revoked: true };
    }
    if (existing.encryptedKey) {
      try {
        const existingKey = await decryptText(existing.encryptedKey, env.LICENSE_ENCRYPTION_KEY);
        return { created: false, key: existingKey, record: existing };
      } catch (error) {
        console.error("[license-worker] Could not decrypt an existing license key.");
      }
    }
    return { created: false, key: null, record: existing };
  }

  const key = generateLicenseKey();
  const hash = await hashLicenseKey(key, env.LICENSE_PEPPER);
  const createdAt = Date.now();
  const record = {
    status: "active",
    paymentId: payment.id,
    paymentLinkId: payment.payment_link_id || null,
    amount: payment.amount || null,
    currency: payment.currency || "INR",
    email: payment.email || null,
    source: source,
    createdAt: createdAt,
    updatedAt: createdAt
  };

  const encryptedKey = await encryptText(key, env.LICENSE_ENCRYPTION_KEY);
  const paymentRecord = Object.assign({}, record, {
    licenseHash: hash,
    encryptedKey: encryptedKey
  });

  await Promise.all([
    env.LICENSES.put(licenseStorageKey(hash), JSON.stringify(record)),
    env.LICENSES.put(paymentKey, JSON.stringify(paymentRecord))
  ]);

  return { created: true, key: key, record: record };
}

async function revokeLicense(env, paymentId, reason, ctx) {
  const paymentKey = paymentStorageKey(paymentId);
  const paymentRecord = await env.LICENSES.get(paymentKey, "json");
  if (!paymentRecord) return false;

  const now = Date.now();
  const updatedPayment = Object.assign({}, paymentRecord, {
    status: "revoked",
    revokedAt: now,
    revokeReason: reason,
    updatedAt: now
  });

  const writes = [env.LICENSES.put(paymentKey, JSON.stringify(updatedPayment))];

  if (paymentRecord.licenseHash) {
    const licenseKey = licenseStorageKey(paymentRecord.licenseHash);
    const licenseRecord = await env.LICENSES.get(licenseKey, "json");
    if (licenseRecord) {
      writes.push(env.LICENSES.put(licenseKey, JSON.stringify(Object.assign({}, licenseRecord, {
        status: "revoked",
        revokedAt: now,
        revokeReason: reason,
        updatedAt: now
      }))));
    }
  }

  await Promise.all(writes);
  return true;
}

async function handleSuccess(url, env) {
  const paymentId = url.searchParams.get("razorpay_payment_id") || "";
  const linkId = url.searchParams.get("razorpay_payment_link_id") || "";
  const referenceId = url.searchParams.get("razorpay_payment_link_reference_id") || "";
  const status = url.searchParams.get("razorpay_payment_link_status") || "";
  const signature = url.searchParams.get("razorpay_signature") || "";
  const secret = assertNonEmpty(env.RAZORPAY_KEY_SECRET, "RAZORPAY_KEY_SECRET");

  const signatureValid = await verifyPaymentLinkSignature({
    paymentLinkId: linkId,
    referenceId: referenceId,
    status: status,
    paymentId: paymentId,
    signature: signature,
    secret: secret
  });

  if (!signatureValid) {
    return htmlPage("Payment could not be verified", "This page needs the signed link Razorpay sends after a payment. Open the success link from Razorpay, or contact support with your payment id.", 400);
  }

  if (status !== "paid") {
    return htmlPage("Payment is not complete", "Razorpay reports this payment as \"" + escapeHtml(status) + "\". If money left your account, wait a minute and refresh this page.", 402);
  }

  let payment;
  try {
    payment = await fetchPayment(env, paymentId);
  } catch (error) {
    return htmlPage("Payment is still processing", "Razorpay has not confirmed the payment yet. Wait a minute and refresh this page. Do not pay twice.", 202);
  }

  if (!isAcceptedPayment(payment, readSettings(env).expectedAmountPaise)) {
    return htmlPage("Payment is not captured", "Razorpay has not captured this payment yet. Wait a minute and refresh. Do not pay twice.", 202);
  }

  if (readSettings(env).paymentLinkId && linkId && readSettings(env).paymentLinkId !== linkId) {
    return htmlPage("Payment link mismatch", "This payment does not belong to the configured Payment Link.", 400);
  }

  const result = await issueLicense(env, payment, "payment_link.success");

  if (result.revoked) {
    return htmlPage("License revoked", "This payment was refunded and its license is no longer active.", 403);
  }

  if (!result.key) {
    return htmlPage("License already issued", "A license was already issued for this payment, but it cannot be shown again. Contact support with your payment id.", 409);
  }

  return htmlPage(
    "You're Pro",
    "Copy this license key and paste it into ContextBridge AI \u2192 Have a license key? \u2192 Verify. Keep it private; anyone with the key can unlock Pro.",
    200,
    result.key
  );
}

async function fetchPayment(env, paymentId) {
  const keyId = assertNonEmpty(env.RAZORPAY_KEY_ID, "RAZORPAY_KEY_ID");
  const keySecret = assertNonEmpty(env.RAZORPAY_KEY_SECRET, "RAZORPAY_KEY_SECRET");
  const base = String(env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1").replace(/\/+$/, "");
  const auth = bytesToBase64(new TextEncoder().encode(keyId + ":" + keySecret));
  const response = await fetch(base + "/payments/" + encodeURIComponent(paymentId), {
    headers: {
      "Authorization": "Basic " + auth,
      "Accept": "application/json"
    }
  });

  if (!response.ok) {
    throw new Error("Razorpay payment lookup failed with HTTP " + response.status);
  }

  return response.json();
}

function readSettings(env) {
  return {
    expectedAmountPaise: Number(env.EXPECTED_AMOUNT_PAISE || 100),
    paymentLinkId: String(env.PAYMENT_LINK_ID || "").trim()
  };
}

function htmlPage(title, message, status, licenseKey) {
  const keyBlock = licenseKey
    ? "<div class=\"key-wrap\"><code id=\"license-key\">" + escapeHtml(licenseKey) + "</code>" +
      "<button type=\"button\" id=\"copy-key\">Copy key</button></div>" +
      "<p class=\"hint\">The key is shown once on this page. Store it somewhere safe.</p>" +
      "<script>" +
      "document.getElementById('copy-key').addEventListener('click', async function () {" +
      "  var text = document.getElementById('license-key').textContent.trim();" +
      "  try { await navigator.clipboard.writeText(text); this.textContent = 'Copied'; }" +
      "  catch (e) { this.textContent = 'Select and copy'; }" +
      "});" +
      "</script>"
    : "";

  const body = [
    "<!doctype html>",
    "<html lang=\"en\">",
    "<head>",
    "<meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
    "<title>" + escapeHtml(title) + " - ContextBridge AI</title>",
    "<style>",
    "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121417;color:#eef2f5;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}",
    "main{width:min(560px,calc(100% - 32px));padding:28px;background:#181c21;border:1px solid #333b45;border-radius:14px}",
    "h1{margin:0 0 10px;font-size:22px;line-height:1.25}",
    "p{margin:0 0 14px;color:#b6c1cc}",
    ".key-wrap{display:flex;gap:8px;align-items:stretch;margin:18px 0 8px}",
    "code{flex:1;padding:14px;background:#0e1114;border:1px solid #2d353f;border-radius:8px;color:#5ee6b0;font:600 15px/1.5 ui-monospace,Consolas,monospace;word-break:break-all}",
    "button{padding:0 16px;border:1px solid #5ee6b0;border-radius:8px;background:#5ee6b0;color:#10261c;font:600 13px/1.2 inherit;cursor:pointer}",
    ".hint{font-size:12px;color:#8d99a5}",
    "a{color:#5ee6b0}",
    "</style>",
    "</head>",
    "<body><main>",
    "<h1>" + escapeHtml(title) + "</h1>",
    "<p>" + escapeHtml(message) + "</p>",
    keyBlock,
    "<p class=\"hint\">Need help? Open ContextBridge AI and use the support link from your purchase.</p>",
    "</main></body></html>"
  ].join("");

  return new Response(body, {
    status: status || 200,
    headers: HTML_HEADERS
  });
}
