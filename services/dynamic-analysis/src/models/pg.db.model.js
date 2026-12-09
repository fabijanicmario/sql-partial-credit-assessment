import pkg from 'pg';
const { Client, Pool } = pkg;
import { BaseDatabase } from './base.db.model.js';

export class PostgresqlDatabase extends BaseDatabase {
  constructor(config) {
    super(config);
    this.client = null;
    this.pool = null;
    this.schema = null;
    this.connectionRetries = 3;
    this.retryDelay = 1000; // ms
    this.isConnected = false;
  }

  async connect() {
    try {
      // Map 'server' property to 'host' which is what pg library expects
      const pgConfig = { ...this.config };
      if (pgConfig.server && !pgConfig.host) {
        pgConfig.host = pgConfig.server;
        delete pgConfig.server;
      }
      
      console.log(`[ℹ️] Connecting to PostgreSQL at ${pgConfig.host}:${pgConfig.port}`);
      
      // Using Pool instead of Client for better connection management
      this.pool = new Pool(pgConfig);
      this.schema = this.config.schema;
      
      // Test the connection by getting a client from the pool
      this.client = await this.pool.connect();
      this.isConnected = true;
      
      await this.initDatabaseAfterConnect();
      console.log("[✅] Status: Connected to PostgreSQL");
      
      // Release the client back to the pool
      this.client.release();
      this.client = null;
    } catch (error) {
      this.isConnected = false;
      console.error("[❌] Failed to connect to PostgreSQL:", error.message);
      throw error;
    }
  }

  async validateConnection() {
    if (!this.isConnected || !this.pool) {
      console.log("[⚠️] Connection lost, attempting to reconnect...");
      await this.connect();
    }
  }

  async initDatabaseAfterConnect() {
    // CREATE FUNCTION custom_now(datetime_string)
    const initQuery = `
    DO $$
    DECLARE
        get_schema_name TEXT;
    BEGIN
        FOR get_schema_name IN
            SELECT schema_name
            FROM information_schema.schemata
            WHERE schema_name NOT IN ('information_schema', 'pg_catalog')
        LOOP
            EXECUTE format(
                'CREATE OR REPLACE FUNCTION %I.custom_now(datetime_string TEXT) RETURNS TIMESTAMP AS $BODY$
                    BEGIN
                        RETURN REPLACE(datetime_string, ''T'', '' '')::TIMESTAMP;
                    END;
                $BODY$ LANGUAGE plpgsql;', get_schema_name
            );
        END LOOP;
    END $$;
    `;
    await this.executeQueryWithRetry("initDatabaseAfterConnect", initQuery, []);
    console.log("[✅] Status: Database initialized");  
  }

  async executeQueryWithRetry(whoami, query, params, retriesLeft = this.connectionRetries) {
    let client = null;
    
    try {
      await this.validateConnection();
      
      // Get a client from the pool
      client = await this.pool.connect();
      
      let executeQuery = "SET search_path TO '"+ this.schema +"', public; \n" + query;
      const result = await client.query(executeQuery, params);
      console.log("[✅] Status: Query executed successfully ("+ whoami +")");
      
      // Handle multiple statements - find the last result that has rows
      // This handles cases where student queries have their own SET commands
      if (Array.isArray(result)) {
        // Find the last result that has rows (SELECT statements)
        for (let i = result.length - 1; i >= 0; i--) {
          if (result[i]?.rows && result[i].rows.length > 0) {
            console.log(`[ℹ️] Found query result at index ${i} with ${result[i].rows.length} rows`);
            return result[i].rows;
          }
        }
        
        // If no result with rows found, return the last result's rows (could be empty)
        const lastResult = result[result.length - 1];
        console.log(`[ℹ️] No results with rows found, returning last result (${lastResult?.rows?.length || 0} rows)`);
        return lastResult?.rows || [];
      } else {
        // Single statement result
        return result?.rows || [];
      }
    } catch (error) {
      if ((error.code === 'ECONNREFUSED' || error.code === '57P01' || error.code === '08006') && retriesLeft > 0) {
        console.log(`[⚠️] Connection error, retrying... (${retriesLeft} attempts left)`);
        await new Promise(resolve => setTimeout(resolve, this.retryDelay));
        
        // Try to reconnect
        try {
          this.isConnected = false;
          if (this.pool) {
            try {
              await this.pool.end();
            } catch (endError) {
              console.error("[⚠️] Error ending pool:", endError.message);
            }
          }
          
          // Make sure to use the corrected configuration with proper host
          const pgConfig = { ...this.config };
          if (pgConfig.server && !pgConfig.host) {
            pgConfig.host = pgConfig.server;
            delete pgConfig.server;
            this.config = pgConfig; // Update the stored config to avoid future mapping
          }
          
          await this.connect();
          return this.executeQueryWithRetry(whoami, query, params, retriesLeft - 1);
        } catch (reconnectError) {
          console.error("[❌] Failed to reconnect:", reconnectError.message);
          throw error; // Throw original error if reconnection fails
        }
      }
      
      // If not a connection issue or no retries left
      console.error(`[❌] Query execution failed (${whoami}):`, error.message);
      throw error;
    } finally {
      // Always release the client back to the pool
      if (client) {
        client.release();
      }
    }
  }

  async executeQuery(whoami, query, params) {
    return this.executeQueryWithRetry(whoami, query, params);
  }

  async close() {
    try {
      if (this.pool) {
        await this.pool.end();
        console.log("[✅] Status: PostgreSQL connection pool closed");
      } else {
        console.log("[ℹ️] PostgreSQL connection pool already closed");
      }
    } catch (error) {
      console.error("[⚠️] Error closing PostgreSQL connection pool:", error.message);
    } finally {
      this.pool = null;
      this.client = null;
      this.isConnected = false;
    }
  }
}
