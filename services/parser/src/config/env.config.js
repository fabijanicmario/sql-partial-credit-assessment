// CONFIG SETTINGS
export default {
    "rabbitMq": {
        "amqp": (process.env.RABBIT_MQ_AMQP) ? process.env.RABBIT_MQ_AMQP : "amqp://codd-rabbitmq",
        "parser_queue": (process.env.RABBIT_MQ_QUEUE) ? process.env.RABBIT_MQ_QUEUE : "parser_queue"
    }
};
