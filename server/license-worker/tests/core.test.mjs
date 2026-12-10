import test from "node:test";
import assert from "node:assert/strict";
import {
  constantTimeEqual,
  corsHeaders,
  decryptText,
  encryptText,
  escapeHtml,
  generateLicenseKey,
  hashLicenseKey,
  isAcceptedPayment,
  isOriginAllowed,
  isValidLicenseKey,
  normalizeLicenseKey,
  parseAllowedOrigins,
  verifyPaymentLinkSignature,
  verifyWebhookSignature
} from "../src/core.js";

const ENCRYPTION_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

test("generated license keys have the expected format", () => {
  for (let i = 0; i < 25; i += 1) {
    const key = generateLicenseKey();
    assert.match(key, /^CB(?:-[A-HJ-NP-Z2-9]{5}){4}$/);
    assert.equal(isValidLicenseKey(key), true);
  }
});

test("license keys normalize and reject bad formats", () => {
  const key = "cb-abcde-fghjk-mnpqr-stuvw";
  assert.equal(normalizeLicenseKey("  " + key + " "), "CB-ABCDE-FGHJK-MNPQR-STUVW");
  assert.equal(isValidLicenseKey("CB-12345-12345-12345-12345"), false);
  assert.equal(isValidLicenseKey("CB-ABCDE-FGHJK-MNPQR"), false);
  assert.equal(isValidLicenseKey(""), false);
});

test("hashing is deterministic and pepper-sensitive", async () => {
  const key = "CB-ABCDE-FGHJK-MNPQR-STUVW";
  const one = await hashLicenseKey(key, "pepper-a");
  const two = await hashLicenseKey(" cb-abcde-fghjk-mnpqr-stuvw ", "pepper-a");
  const three = await hashLicenseKey(key, "pepper-b");
  assert.equal(one, two);
  assert.notEqual(one, three);
  assert.match(one, /^[0-9a-f]{64}$/);
});

test("constant time comparison only matches equal strings", () => {
  assert.equal(constantTimeEqual("abc", "abc"), true);
  assert.equal(constantTimeEqual("abc", "abd"), false);
  assert.equal(constantTimeEqual("abc", "abcd"), false);
  assert.equal(constantTimeEqual("", ""), true);
});

test("webhook signature verification uses the raw body", async () => {
  const body = JSON.stringify({ event: "payment.captured", payload: {} });
  const secret = "webhook-secret";
  const { hmacSha256Hex } = await import("../src/core.js");
  const signature = await hmacSha256Hex(secret, body);
  assert.equal(await verifyWebhookSignature(body, signature, secret), true);
  assert.equal(await verifyWebhookSignature(body + " ", signature, secret), false);
  assert.equal(await verifyWebhookSignature(body, "deadbeef", secret), false);
});

test("payment link signature binds link, reference, status, and payment", async () => {
  const { hmacSha256Hex } = await import("../src/core.js");
  const secret = "key-secret";
  const message = ["link_1", "ref_1", "paid", "pay_1"].join("|");
  const signature = await hmacSha256Hex(secret, message);
  const input = {
    paymentLinkId: "link_1",
    referenceId: "ref_1",
    status: "paid",
    paymentId: "pay_1",
    signature,
    secret
  };
  assert.equal(await verifyPaymentLinkSignature(input), true);
  assert.equal(await verifyPaymentLinkSignature(Object.assign({}, input, { paymentId: "pay_2" })), false);
  assert.equal(await verifyPaymentLinkSignature(Object.assign({}, input, { secret: "other" })), false);
});

test("license keys round-trip through AES-GCM encryption", async () => {
  const key = generateLicenseKey();
  const encrypted = await encryptText(key, ENCRYPTION_KEY);
  assert.notEqual(encrypted, key);
  assert.equal(await decryptText(encrypted, ENCRYPTION_KEY), key);
  await assert.rejects(() => decryptText(encrypted, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE="));
});

test("only captured INR payments at or above the expected amount are accepted", () => {
  const base = { status: "captured", currency: "INR", amount: 100 };
  assert.equal(isAcceptedPayment(base, 100), true);
  assert.equal(isAcceptedPayment(base, 99), true);
  assert.equal(isAcceptedPayment(Object.assign({}, base, { amount: 99 }), 100), false);
  assert.equal(isAcceptedPayment(Object.assign({}, base, { status: "authorized" }), 100), false);
  assert.equal(isAcceptedPayment(Object.assign({}, base, { currency: "USD" }), 100), false);
});

test("CORS allow-list handles exact, wildcard, and default origins", () => {
  assert.deepEqual(parseAllowedOrigins(""), ["*"]);
  assert.deepEqual(parseAllowedOrigins(" https://a.test, chrome-extension://* "), [
    "https://a.test",
    "chrome-extension://*"
  ]);
  assert.equal(isOriginAllowed("chrome-extension://abc", ["chrome-extension://*"]), true);
  assert.equal(isOriginAllowed("https://evil.test", ["https://a.test"]), false);
  assert.equal(corsHeaders("chrome-extension://abc", ["chrome-extension://*"])["Access-Control-Allow-Origin"], "chrome-extension://abc");
  assert.equal(corsHeaders("https://evil.test", ["https://a.test"])["Access-Control-Allow-Origin"], undefined);
});

test("HTML escaping protects the success page", () => {
  assert.equal(escapeHtml('<script>"x"</script>'), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
});
