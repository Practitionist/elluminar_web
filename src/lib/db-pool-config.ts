import type { PoolConfig } from "pg";

const LOCAL_HOSTS = new Set(["", "localhost", "127.0.0.1", "[::1]"]);
/** Supabase's port for transaction mode, on both of its poolers. */
const TRANSACTION_POOLER_PORT = "6543";

/** `DATABASE_CA_CERT` may hold real line breaks or `\n`, depending on how it was pasted. */
function pem(certificate: string) {
  return certificate.replace(/\\n/g, "\n").trim();
}

/**
 * Connection settings for the runtime pool: a small pool that gives up quickly, and TLS
 * to anything that is not this machine.
 *
 * Supabase signs its certificates with its own authority, so the server can only be
 * verified when `caCert` holds that certificate. Without it the connection is encrypted
 * but the server is not verified. `sslmode` in the URL cannot switch TLS off for a
 * remote host.
 */
export function databasePoolConfig(url: string, caCert?: string): PoolConfig {
  const config: PoolConfig = {
    connectionString: url,
    // Transaction poolers multiplex connections; keep the local pool small.
    max: 5,
    // Covers a full pool as well as an unreachable server.
    connectionTimeoutMillis: 10_000,
    // Short, so an instance about to be suspended does not hold pooler connections.
    idleTimeoutMillis: 5_000,
    keepAlive: true,
    // The limit on our side; the server's own limits are shorter, so it gives up first.
    query_timeout: 40_000,
  };
  // Sent when connecting, which a transaction pooler ignores or refuses. There they are set
  // on the database role instead (deployment runbook, section 1).
  const serverLimits: PoolConfig = {
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 30_000,
  };

  // Absent while building or testing without an environment.
  if (!url || !URL.canParse(url)) return config;
  const parsed = new URL(url);
  if (parsed.port !== TRANSACTION_POOLER_PORT) Object.assign(config, serverLimits);
  if (LOCAL_HOSTS.has(parsed.hostname)) return config;

  const mode = parsed.searchParams.get("sslmode") ?? "";
  // pg lets these override the `ssl` setting below.
  for (const param of ["ssl", "sslmode", "uselibpqcompat"]) parsed.searchParams.delete(param);
  return {
    ...config,
    connectionString: parsed.toString(),
    ssl: caCert
      ? { ca: pem(caCert), rejectUnauthorized: true }
      : { rejectUnauthorized: mode.startsWith("verify-") },
  };
}
