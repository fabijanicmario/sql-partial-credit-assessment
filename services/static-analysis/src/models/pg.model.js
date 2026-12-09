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
      port: 5432,
    });
  }

  async connect() {
    try {
      await this.pool.connect();
      console.log("Connected to the PostgreSQL database");
    } catch (error) {
      console.error("Could not connect to the database", error);
    }
  }

  async disconnect() {
    await this.pool.end();
    console.log("Disconnected from the PostgreSQL database");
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
