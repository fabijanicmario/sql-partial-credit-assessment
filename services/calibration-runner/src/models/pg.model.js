import pkg from "pg";
const { Pool } = pkg;
import config from "../config/env.config.js";

export default class PostgresDB {
    constructor() {
        this.pool = new Pool({
            host: config.database.host,
            database: config.database.database,
            user: config.database.user,
            password: config.database.password,
            port: config.database.port
        });
    }

    async executeQuery(query, params = []) {
        const client = await this.pool.connect();
        try {
            const res = await client.query(query, params);
            return res.rows;
        } finally {
            client.release();
        }
    }

    async closePool() {
        await this.pool.end();
    }
}
