// CONFIG SETTINGS
export default {
  rabbitMq: {
    amqp: process.env.RABBIT_MQ_AMQP ? process.env.RABBIT_MQ_AMQP : "amqp://localhost",
    queue: process.env.RABBIT_MQ_QUEUE ? process.env.RABBIT_MQ_QUEUE : "sql_queue",
  },
  database: {
    host: process.env.PG_HOST ? process.env.PG_HOST : "",
    database: process.env.PG_DATABASE ? process.env.PG_DATABASE : "",
    user: process.env.PG_USER ? process.env.PG_USER : "postgres",
    password: process.env.PG_PASSWORD ? process.env.PG_PASSWORD : "",
    port: process.env.PG_PORT ? process.env.PG_PORT : 5432,
  },
};
