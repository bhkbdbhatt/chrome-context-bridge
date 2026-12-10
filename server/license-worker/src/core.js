/**
 * ContextBridge AI - license service core
 *
 * Pure, dependency-free helpers shared by the Cloudflare Worker and the Node
 * tests. Nothing here reads environment variables directly; callers pass the
 * secrets they need.
 */

export const LICENSE_PREFIX = "CB";
export const LICENSE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const LICENSE_GROUP_SIZE = 5;
export const LICENSE_GROUP_COUNT = 4;

export function getWebCrypto() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error("Web Crypto is unavailable in this runtime.");
  }
  return globalThis.crypto;
}

export function bytesToBase64(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  throw new Error("No base64 encoder is available.");
}

export function base64ToBytes(value) {
  const text = String(value || "");
  if (typeof atob === "function") {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(text, "base64"));
  }
  throw new Error("No base64 decoder is available.");
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(a, b) {
  const left = String(a == null ? "" : a);
  const right = String(b == null ? "" : b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value == null ? "" : value));
  const digest = await getWebCrypto().subtle.digest("SHA-256", data);
  return toHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret, message) {
  const encoder = new TextEncoder();
  const key = await getWebCrypto().subtle.importKey(
    "raw",
    encoder.encode(String(secret || "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await getWebCrypto().subtle.sign("HMAC", key, encoder.encode(String(message || "")));
  return toHex(new Uint8Array(signature));
}

export async function verifyWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return constantTimeEqual(expected, String(signature).trim().toLowerCase());
}

export async function verifyPaymentLinkSignature(input) {
  const options = input || {};
  if (!options.secret || !options.signature) return false;
  if (!options.paymentLinkId || !options.paymentId || !options.status) return false;

  const message = [
    options.paymentLinkId,
    options.referenceId || "",
    options.status,
    options.paymentId
  ].join("|");
  const expected = await hmacSha256Hex(options.secret, message);
  return constantTimeEqual(expected, String(options.signature).trim().toLowerCase());
}

export function generateLicenseKey() {
  const crypto = getWebCrypto();
  const groups = [];
  for (let group = 0; group < LICENSE_GROUP_COUNT; group += 1) {
    const bytes = new Uint8Array(LICENSE_GROUP_SIZE);
    crypto.getRandomValues(bytes);
    let text = "";
    for (let i = 0; i < bytes.length; i += 1) {
      text += LICENSE_ALPHABET[bytes[i] % LICENSE_ALPHABET.length];
    }
    groups.push(text);
  }
  return LICENSE_PREFIX + "-" + groups.join("-");
}

export function normalizeLicenseKey(value) {
  return String(value || "").trim().toUpperCase();
}

export function isValidLicenseKey(value) {
  const normalized = normalizeLicenseKey(value);
  const pattern = new RegExp(
    "^" + LICENSE_PREFIX + "(?:-[A-HJ-NP-Z2-9]{" + LICENSE_GROUP_SIZE + "}){" + LICENSE_GROUP_COUNT + "}$"
  );
  return pattern.test(normalized);
}

export async function hashLicenseKey(value, pepper) {
  const normalized = normalizeLicenseKey(value);
  return sha256Hex(String(pepper || "") + ":" + normalized);
}

export function licenseStorageKey(hash) {
  return "license:" + String(hash || "");
}

export function paymentStorageKey(paymentId) {
  return "payment:" + String(paymentId || "");
}

export function eventStorageKey(eventId) {
  return "event:" + String(eventId || "");
}

export function assertNonEmpty(value, name) {
  if (!value || !String(value).trim()) {
    throw new Error(name + " is required.");
  }
  return String(value).trim();
}

export function normalizeAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount);
}

export function isAcceptedPayment(payment, expectedAmountPaise) {
  if (!payment || typeof payment !== "object") return false;
  if (String(payment.status || "").toLowerCase() !== "captured") return false;
  if (String(payment.currency || "").toUpperCase() !== "INR") return false;
  const amount = normalizeAmount(payment.amount);
  if (amount === null) return false;
  return amount >= Number(expectedAmountPaise || 0);
}

export async function encryptText(plainText, rawKey) {
  const crypto = getWebCrypto();
  const keyBytes = base64ToBytes(rawKey);
  if (keyBytes.length !== 32) {
    throw new Error("LICENSE_ENCRYPTION_KEY must be 32 base64-encoded bytes.");
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(String(plainText || ""))
  );
  return "v1." + bytesToBase64(iv) + "." + bytesToBase64(new Uint8Array(ciphertext));
}

export async function decryptText(payload, rawKey) {
  const crypto = getWebCrypto();
  const parts = String(payload || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted payload.");
  }
  const keyBytes = base64ToBytes(rawKey);
  if (keyBytes.length !== 32) {
    throw new Error("LICENSE_ENCRYPTION_KEY must be 32 base64-encoded bytes.");
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(parts[1]) },
    key,
    base64ToBytes(parts[2])
  );
  return new TextDecoder().decode(plaintext);
}

export function parseAllowedOrigins(value) {
  const raw = String(value || "").trim();
  if (!raw) return ["*"];
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return false;
  const allowed = Array.isArray(allowedOrigins) ? allowedOrigins : ["*"];
  if (allowed.includes("*")) return true;
  return allowed.some((entry) => {
    if (entry === origin) return true;
    if (entry.endsWith("*") && origin.startsWith(entry.slice(0, -1))) return true;
    return false;
  });
}

export function corsHeaders(origin, allowedOrigins) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (isOriginAllowed(origin, allowedOrigins)) {
    headers["Access-Control-Allow-Origin"] = origin || "*";
  }
  return headers;
}

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
