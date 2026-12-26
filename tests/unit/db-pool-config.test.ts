import { Client } from "pg";
import { describe, expect, it } from "vitest";

import { databasePoolConfig } from "@/lib/db-pool-config";

const REMOTE = "postgresql://postgres.ref:p%40ss@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";
const CA = "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----";

/** What pg makes of the settings, after it has merged the URL into them. */
const effective = (url: string, ca?: string) =>
  new Client(databasePoolConfig(url, ca)) as unknown as {
    ssl: false | { ca?: string; rejectUnauthorized?: boolean } | undefined;
    connectionParameters: { password: string; host: string };
  };

describe("databasePoolConfig", () => {
  it.each(["localhost", "127.0.0.1", "[::1]"])("leaves %s without TLS, as CI's Postgres needs", (host) => {
    expect(effective(`postgresql://ci:ci@${host}:5432/ci`, CA).ssl).toBeFalsy();
  });

  it.each(["", "?sslmode=disable", "?ssl=false", "?ssl=0", "?uselibpqcompat=true&sslmode=disable"])(
    "requires TLS for a remote host with %j",
    (query) => {
      const client = effective(REMOTE + query);
      expect(client.ssl).toEqual({ rejectUnauthorized: false });
      expect(client.connectionParameters.password).toBe("p@ss");
    },
  );

  it("verifies the server when it is given the authority, or asked to by the URL", () => {
    expect(effective(`${REMOTE}?sslmode=require`, CA).ssl).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
      rejectUnauthorized: true,
    });
    expect(effective(`${REMOTE}?sslmode=verify-full`).ssl).toEqual({ rejectUnauthorized: true });
  });

  it("bounds connecting, idling and querying", () => {
    const config = databasePoolConfig(REMOTE);
    expect(config.connectionTimeoutMillis).toBeLessThanOrEqual(10_000);
    expect(config.idleTimeoutMillis).toBeLessThanOrEqual(10_000);
    // A transaction pooler may refuse a connection that asks for server-side limits.
    expect(config).not.toHaveProperty("statement_timeout");

    // The server gives up first, so the connection is usable again when we stop waiting.
    const direct = databasePoolConfig("postgresql://ci:ci@localhost:5432/ci");
    expect(direct.statement_timeout as number).toBeLessThan(direct.query_timeout!);
  });

  it("does not throw without a database URL", () => {
    expect(() => databasePoolConfig(undefined as unknown as string)).not.toThrow();
  });
});
