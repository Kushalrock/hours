import { SQL } from "bun";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://hours:hours@localhost:5432/hours";

export const sql = new SQL(DATABASE_URL);

export type Tx = SQL;

/** Restricted role used inside user transactions when the app connects as a superuser. */
const RLS_ROLE = "hours_rls";
let useRlsRole = false;

/**
 * Superusers bypass row-level security. Managed databases (e.g. Dokploy's Postgres) often hand the
 * app a superuser, so in that case create a restricted role and switch to it inside every user
 * transaction. With a normal app role (deploy/init-db.sh) this does nothing. Call after migrations.
 */
export async function prepareRls(): Promise<"role" | "native"> {
  const [me] = await sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
  if (!me?.rolsuper && !me?.rolbypassrls) {
    useRlsRole = false;
    return "native";
  }
  await sql.unsafe(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RLS_ROLE}') THEN
        CREATE ROLE ${RLS_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO ${RLS_ROLE};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${RLS_ROLE};
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${RLS_ROLE};
  `);
  useRlsRole = true;
  return "role";
}

/** Run `fn` in a transaction scoped to `userId` so row-level security applies. */
export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    if (useRlsRole) await tx.unsafe(`SET LOCAL ROLE ${RLS_ROLE}`);
    await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx as unknown as Tx);
  }) as Promise<T>;
}
