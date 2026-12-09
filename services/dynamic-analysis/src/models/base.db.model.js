export class BaseDatabase {
  constructor(config) {
    this.config = config;
  }

  async connect() {
    throw new Error("[❌] Error message: connect() must be implemented by subclasses");
  }

  async executeQuery(whoami, query, params) {
    throw new Error("[❌] Error message: executeQuery() must be implemented by subclasses");
  }

  async close() {
    throw new Error("[❌] Error message: close() must be implemented by subclasses");
  }
}
