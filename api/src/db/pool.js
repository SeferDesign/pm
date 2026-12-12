import mysql from 'mysql2/promise';

let pool;

// Builds a pool from a mysql:// URL. Tests use it to open a throwaway database next to the configured one.
export function createPool(connectionUrl) {
  const databaseUrl = new URL(connectionUrl);
  if (!['mysql:', 'mysql2:'].includes(databaseUrl.protocol)) {
    throw new Error('DATABASE_URL must use the mysql:// scheme');
  }
  return mysql.createPool({
    host: databaseUrl.hostname,
    port: Number(databaseUrl.port || 3306),
    user: decodeURIComponent(databaseUrl.username),
    password: decodeURIComponent(databaseUrl.password),
    database: decodeURIComponent(databaseUrl.pathname.slice(1)),
    // A fresh MySQL 8.4 wants the server's RSA key for the first password login and the driver refuses to fetch it over a
    // connection without TLS. The database is on a private network next to the API, so the deploy allows it with
    // `?allowPublicKeyRetrieval=true` on DATABASE_URL.
    allowPublicKeyRetrieval: databaseUrl.searchParams.get('allowPublicKeyRetrieval') === 'true',
    waitForConnections: true,
    connectionLimit: 10,
    // A database that is down answers a new connection with a hang unless told to give up; and idle connections send keep-alives so a
    // firewall does not drop them (which shows up as "connection lost" on the next query).
    connectTimeout: 10_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    dateStrings: true,
    decimalNumbers: true
  });
}

export function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL must be configured with a MySQL connection URL');
    }
    pool = createPool(process.env.DATABASE_URL);
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

// What the driver reports when the database cannot be reached or has just gone away: the server is unavailable, which is not a bug in
// the request and is worth a client trying again.
const unavailable = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST',
  'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN', 'ER_ABORTING_CONNECTION', 'POOL_CLOSED']);

export function isDatabaseUnavailable(error) {
  return Boolean(error) && (unavailable.has(error.code) || error.fatal === true);
}
