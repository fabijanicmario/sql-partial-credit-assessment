import pkg from 'pg';
const { Pool } = pkg;
import config from "../config/env.config.js";

export default class PostgresDB {
  constructor() {
    this.pool = new Pool({
      host: config.database.host,
      database: config.database.database,
      user: config.database.user,
      password: config.database.password,
      port: config.database.port,
    });
  }

  async connect() {
    try {
      // Test the connection by running a simple query
      await this.pool.query('SELECT 1');
      console.log("Connected to the PostgreSQL database");
    } catch (error) {
      console.error("Could not connect to the database", error);
      throw error;
    }
  }

  async disconnect() {
    try {
    await this.pool.end();
    console.log("Disconnected from the PostgreSQL database");
    } catch (error) {
      console.error("Error disconnecting from PostgreSQL:", error);
      throw error;
    }
  }

  async executeQuery(query, params = []) {
    try {
      const { rows } = await this.pool.query(query, params);
      return rows;
    } catch (error) {
      console.error("Error executing query", error);
      throw error;
    }
  }
}
