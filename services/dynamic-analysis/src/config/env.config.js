export default {
  rabbitMq: {
    amqp: process.env.RABBIT_MQ_AMQP ?? "amqp://codd-rabbitmq",
    dynamic_analysis_queue: process.env.RABBIT_MQ_DANALYSISQUEUE ?? "dynamic_analysis_queue",
  },
  database: {
    mssql: {
      server: process.env.MSSQL_HOST ?? "",
      port: parseInt(process.env.MSSQL_PORT ?? ""),
      user: process.env.MSSQL_USER ?? "",
      password: process.env.MSSQL_PASSWORD ?? "",
      pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000
      },
      requestTimeout: 40000,
      options: {
        encrypt: false,
        trustServerCertificate: true,
      }
    },
    postgresql: {
      user: process.env.PG_USER ?? "",
      password: process.env.PG_PASSWORD ?? "",
      server: process.env.PG_HOST ?? "",
      port: parseInt(process.env.PG_PORT ?? ""),
      statement_timeout: 10000
    },
  },
};
