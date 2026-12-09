// CONFIG SETTINGS
export default {
    rabbitMq: {
        amqp: (process.env.RABBIT_MQ_AMQP) ? process.env.RABBIT_MQ_AMQP : "amqp://codd-rabbitmq",
        queue: process.env.RABBIT_MQ_QUEUE ? process.env.RABBIT_MQ_QUEUE : "sql_queue",
        static_analysis_queue: (process.env.RABBIT_MQ_SANALYSISQUEUE) ? process.env.RABBIT_MQ_SANALYSISQUEUE : "static_analysis_queue",
        parser_queue: (process.env.RABBIT_MQ_PARSERQUEUE) ? process.env.RABBIT_MQ_PARSERQUEUE : "parser_queue",
    },
    database: {
        host: process.env.PG_HOST ? process.env.PG_HOST : "",
        database: process.env.PG_DATABASE ? process.env.PG_DATABASE : "",
        user: process.env.PG_USER ? process.env.PG_USER : "",
        password: process.env.PG_PASSWORD ? process.env.PG_PASSWORD : "",
    },
};
