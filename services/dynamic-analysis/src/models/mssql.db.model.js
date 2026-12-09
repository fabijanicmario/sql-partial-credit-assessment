import sql from "mssql";
import { BaseDatabase } from "./base.db.model.js";

export class MssqlDatabase extends BaseDatabase {
  constructor(config) {
    super(config);
    this.pool = null;
    this.connectionRetries = 3;
    this.retryDelay = 1000; // ms
  }

  async connect() {
    try {
      this.pool = await sql.connect(this.config);
      console.log("[✅] Status: Connected to MSSQL");
    } catch (error) {
      console.error("[❌] Failed to connect to MSSQL:", error.message);
      throw error;
    }
  }

  async validateConnection() {
    if (!this.pool || this.pool.closed) {
      console.log("[⚠️] Connection lost, attempting to reconnect...");
      await this.connect();
    }
  }

  async executeQueryWithRetry(whoami, query, params, retriesLeft = this.connectionRetries) {
    try {
      await this.validateConnection();
      return await this.streamQuery(whoami, query, params);
    } catch (error) {
      if (error.code === 'ECONNCLOSED' && retriesLeft > 0) {
        console.log(`[⚠️] Connection closed, retrying... (${retriesLeft} attempts left)`);
        await new Promise(resolve => setTimeout(resolve, this.retryDelay));
        try {
          await this.connect();
          return this.executeQueryWithRetry(whoami, query, params, retriesLeft - 1);
        } catch (reconnectError) {
          console.error("[❌] Failed to reconnect:", reconnectError.message);
          throw error;
        }
      }
      console.error(`[❌] Query execution failed (${whoami}):`, error.message);
      throw error;
    }
  }

  // ponytail: streams rows and hard-caps at MAX_ROWS to prevent OOM on cartesian-product student queries.
  // Upgrade path: push the cap to SQL Server with SET ROWCOUNT if even streaming proves too slow.
  streamQuery(whoami, query, params) {
    const MAX_ROWS = 10000;
    return new Promise((resolve, reject) => {
      const rows = [];
      let limitReached = false;

      const request = this.pool.request();
      request.stream = true;

      if (params) {
        params.forEach((param, index) => request.input(`param${index + 1}`, param));
      }

      request.on('row', row => {
        if (limitReached) return;
        rows.push(row);
        if (rows.length >= MAX_ROWS) {
          limitReached = true;
          console.log(`[⚠️] (${whoami}) Row cap ${MAX_ROWS} reached — cancelling query`);
          request.cancel();
        }
      });

      request.on('error', err => {
        if (limitReached) {
          console.log(`[✅] (${whoami}) Returning ${rows.length} rows (capped)`);
          resolve(rows);
        } else {
          reject(err);
        }
      });

      request.on('done', () => {
        console.log(`[✅] Status: Query executed successfully (${whoami}) — ${rows.length} rows`);
        resolve(rows);
      });

      request.query(query);
    });
  }

  async executeQuery(whoami, query, params) {
    return this.executeQueryWithRetry(whoami, query, params);
  }

  async close() {
    if (this.pool && !this.pool.closed) {
      await this.pool.close();
      console.log("[✅] Status: MSSQL connection closed");
    } else {
      console.log("[ℹ️] Connection already closed");
    }
    this.pool = null;
  }
}
