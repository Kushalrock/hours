// Server-side secrets: AES-256-GCM encryption with SECRET_KEY, stored in the `secrets` table.
// Also HMAC signing for short-lived tokens (OAuth state, Google channel tokens).
// Nothing here is ever logged, synced or exported.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { asUser } from "./db.ts";

let cachedKey: Buffer | null = null;
let cachedFrom = "";

/** The 32-byte key from SECRET_KEY (base64). Throws a clear error when it is missing or the wrong size. */
function secretKey(): Buffer {
  const raw = process.env.SECRET_KEY ?? "";
  if (cachedKey && raw === cachedFrom) return cachedKey;
  if (!raw) throw new Error("SECRET_KEY isn't set on this server.");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("SECRET_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32).");
  cachedKey = key;
  cachedFrom = raw;
  return key;
}

export function hasSecretKey(): boolean {
  try {
    secretKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypt `plain`. `context` is bound as additional authenticated data, so a ciphertext copied
 * to another user or slot fails to decrypt. Output: `v1:<base64 iv|tag|ciphertext>`.
 */
export function encrypt(plain: string, context = ""): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64")}`;
}

export function decrypt(sealed: string, context = ""): string {
  if (!sealed.startsWith("v1:")) throw new Error("Unknown secret format.");
  const buf = Buffer.from(sealed.slice(3), "base64");
  const decipher = createDecipheriv("aes-256-gcm", secretKey(), buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

const aad = (userId: string, kind: string, key: string) => `${userId}\n${kind}\n${key}`;

/** Store an encrypted secret, e.g. putSecret(user, "google_refresh", accountId, token) or (user, "ai_key", "openrouter", key). */
export async function putSecret(userId: string, kind: string, key: string, value: string): Promise<void> {
  const sealed = encrypt(value, aad(userId, kind, key));
  await asUser(userId, (tx) => tx`
    INSERT INTO secrets (user_id, kind, key, value, updated_at)
    VALUES (${userId}, ${kind}, ${key}, ${sealed}, now())
    ON CONFLICT (user_id, kind, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
}

/** Decrypted secret, or null when none is stored. */
export async function getSecret(userId: string, kind: string, key: string): Promise<string | null> {
  const [row] = await asUser(userId, (tx) => tx`
    SELECT value FROM secrets WHERE user_id = ${userId} AND kind = ${kind} AND key = ${key}`);
  if (!row) return null;
  return decrypt(row.value, aad(userId, kind, key));
}

export async function deleteSecret(userId: string, kind: string, key: string): Promise<void> {
  await asUser(userId, (tx) => tx`DELETE FROM secrets WHERE user_id = ${userId} AND kind = ${kind} AND key = ${key}`);
}

/** Keys of stored secrets of one kind (never the values). */
export async function listSecretKeys(userId: string, kind: string): Promise<string[]> {
  const rows = await asUser(userId, (tx) => tx`SELECT key FROM secrets WHERE user_id = ${userId} AND kind = ${kind} ORDER BY key`);
  return rows.map((r: { key: string }) => r.key);
}

/** Signing key derived from SECRET_KEY so it is never the same bytes as the encryption key. */
function signKey(): Buffer {
  return createHash("sha256").update(secretKey()).update("hours-sign-v1").digest();
}

export function hmac(data: string): string {
  return createHmac("sha256", signKey()).update(data).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Signed, expiring token carrying a small JSON payload: `<payload>.<sig>`. */
export function signToken(payload: Record<string, unknown>, ttlSeconds: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlSeconds * 1000 })).toString("base64url");
  return `${body}.${hmac(body)}`;
}

export function verifyToken<T extends Record<string, unknown>>(token: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, hmac(body))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}
