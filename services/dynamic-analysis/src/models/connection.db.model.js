import { MssqlDatabase } from './mssql.db.model.js';
import { PostgresqlDatabase } from './pg.db.model.js';
import serviceConfig from "../config/env.config.js";

export function getDatabaseConnection(dbType, database, schema) {
  let prepareConfigDatabase = serviceConfig.database[dbType];
  prepareConfigDatabase.database = database;
  prepareConfigDatabase.schema = schema;

  if (dbType === 'mssql') {
    return new MssqlDatabase(prepareConfigDatabase);
  } else if (dbType === 'postgresql') {
    return new PostgresqlDatabase(prepareConfigDatabase);
  } else {
    throw new Error('[❌] Error message: Unsupported database type');
  }
}
