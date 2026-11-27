import { SQL } from "bun";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://hours:hours@localhost:5432/hours";

export const sql = new SQL(DATABASE_URL);

export type Tx = SQL;

/** Run `fn` in a transaction scoped to `userId` so row-level security applies. */
export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx as unknown as Tx);
  }) as Promise<T>;
}
