// Accounts and sessions. Passwords use argon2id (Bun.password).

import { newId } from "@hours/shared";
import { sql } from "./db.ts";

export interface User {
  id: string;
  email: string;
  must_change_password: boolean;
  created_at: Date;
  last_seen_at: Date | null;
}

export interface SessionRow {
  id: string;
  user_id: string;
  device_name: string;
  platform: string;
  created_at: Date;
  last_used_at: Date;
}

export const MIN_PASSWORD = 12;

export function hashPassword(pw: string): Promise<string> {
  return Bun.password.hash(pw, { algorithm: "argon2id" });
}

export function verifyPassword(pw: string, hash: string): Promise<boolean> {
  return Bun.password.verify(pw, hash);
}

export function normaliseEmail(e: string): string {
  return e.trim().toLowerCase();
}

/** Readable starting password: four groups of letters and digits. */
export function generatePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

function randomToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

export async function findUserByEmail(email: string): Promise<(User & { password_hash: string }) | undefined> {
  const [u] = await sql`SELECT * FROM users WHERE email = ${normaliseEmail(email)}`;
  return u;
}

export async function createUser(email: string): Promise<{ user: User; password: string }> {
  const password = generatePassword();
  const id = newId();
  const [user] = await sql`
    INSERT INTO users (id, email, password_hash, must_change_password)
    VALUES (${id}, ${normaliseEmail(email)}, ${await hashPassword(password)}, TRUE)
    RETURNING id, email, must_change_password, created_at, last_seen_at`;
  return { user, password };
}

/**
 * First account on a fresh server, from HOURS_BOOTSTRAP_EMAIL / HOURS_BOOTSTRAP_PASSWORD. Does nothing
 * once any account exists. The password is a starting password: it must be changed at first sign-in.
 */
export async function bootstrapFirstUser(email: string | undefined, password: string | undefined): Promise<string | null> {
  if (!email || !password) return null;
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM users`;
  if (n > 0) return null;
  await sql`
    INSERT INTO users (id, email, password_hash, must_change_password)
    VALUES (${newId()}, ${normaliseEmail(email)}, ${await hashPassword(password)}, TRUE)`;
  return normaliseEmail(email);
}

/** New starting password, ends all sessions, must change again. */
export async function resetPassword(email: string): Promise<string | null> {
  const password = generatePassword();
  const hash = await hashPassword(password);
  return sql.begin(async (tx) => {
    const [u] = await tx`
      UPDATE users SET password_hash = ${hash}, must_change_password = TRUE
      WHERE email = ${normaliseEmail(email)} RETURNING id`;
    if (!u) return null;
    await tx`DELETE FROM sessions WHERE user_id = ${u.id}`;
    return password;
  });
}

export async function listUsers(): Promise<User[]> {
  return sql`SELECT id, email, must_change_password, created_at, last_seen_at FROM users ORDER BY email`;
}

/** Deletes the account and all its data (records, secrets and sessions cascade). */
export async function removeUser(email: string): Promise<boolean> {
  const rows = await sql`DELETE FROM users WHERE email = ${normaliseEmail(email)} RETURNING id`;
  return rows.length > 0;
}

export async function changePassword(userId: string, newPassword: string, keepSession?: string): Promise<void> {
  const hash = await hashPassword(newPassword);
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET password_hash = ${hash}, must_change_password = FALSE WHERE id = ${userId}`;
    if (keepSession) await tx`DELETE FROM sessions WHERE user_id = ${userId} AND id <> ${keepSession}`;
  });
}

export async function createSession(userId: string, deviceName: string, platform: string): Promise<{ token: string; session: SessionRow }> {
  const token = randomToken();
  const [session] = await sql`
    INSERT INTO sessions (id, user_id, token_hash, device_name, platform)
    VALUES (${newId()}, ${userId}, ${hashToken(token)}, ${deviceName.slice(0, 80)}, ${platform.slice(0, 20)})
    RETURNING id, user_id, device_name, platform, created_at, last_used_at`;
  await sql`UPDATE users SET last_seen_at = now() WHERE id = ${userId}`;
  return { token, session };
}

export async function sessionFromToken(token: string): Promise<{ session: SessionRow; user: User } | null> {
  const [row] = await sql`
    SELECT s.id AS session_id, s.device_name, s.platform, s.created_at AS s_created, s.last_used_at,
           u.id, u.email, u.must_change_password, u.created_at, u.last_seen_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${hashToken(token)}`;
  if (!row) return null;
  // Touch at most once a minute.
  if (Date.now() - new Date(row.last_used_at).getTime() > 60_000) {
    await sql`UPDATE sessions SET last_used_at = now() WHERE id = ${row.session_id}`;
    await sql`UPDATE users SET last_seen_at = now() WHERE id = ${row.id}`;
  }
  return {
    session: { id: row.session_id, user_id: row.id, device_name: row.device_name, platform: row.platform, created_at: row.s_created, last_used_at: row.last_used_at },
    user: { id: row.id, email: row.email, must_change_password: row.must_change_password, created_at: row.created_at, last_seen_at: row.last_seen_at },
  };
}

export async function listSessions(userId: string): Promise<SessionRow[]> {
  return sql`SELECT id, user_id, device_name, platform, created_at, last_used_at FROM sessions WHERE user_id = ${userId} ORDER BY last_used_at DESC`;
}

export async function deleteSession(userId: string, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM sessions WHERE user_id = ${userId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}
