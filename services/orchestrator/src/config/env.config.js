// CONFIG SETTINGS
export default {
    "rabbitMq": {
        "amqp": (process.env.RABBIT_MQ_AMQP) ? process.env.RABBIT_MQ_AMQP : "amqp://codd-rabbitmq",
        "sql_queue": (process.env.RABBIT_MQ_SQLQUEUE) ? process.env.RABBIT_MQ_SQLQUEUE : "sql_queue",
        "parser_queue": (process.env.RABBIT_MQ_PARSERQUEUE) ? process.env.RABBIT_MQ_PARSERQUEUE : "parser_queue",
        "static_analysis_queue": (process.env.RABBIT_MQ_SANALYSISQUEUE) ? process.env.RABBIT_MQ_SANALYSISQUEUE : "static_analysis_queue",
        "dynamic_analysis_queue": (process.env.RABBIT_MQ_DANALYSISQUEUE) ? process.env.RABBIT_MQ_DANALYSISQUEUE : "dynamic_analysis_queue"
    }
};
