import amqp from 'amqplib';

let amqpConnection;
let amqpChannel;
let ackQueueResult;

const rabbitMqConnect = async (rabbitMqUrl) => {
    try {
        if (amqpConnection) {
            await rabbitMqcloseConnection();  // Close existing connection
        }
        amqpConnection = await amqp.connect(rabbitMqUrl);
        amqpChannel = await amqpConnection.createChannel();
    } catch (error) {
        console.error('Error connecting to RabbitMQ:', error);
        throw error;
    }
};

const rabbitMqSendToQueue = async (queueName, message) => {
    try {
        await amqpChannel.assertQueue(queueName, { durable: true });
        ackQueueResult = await amqpChannel.assertQueue('', { exclusive: false });
        amqpChannel.sendToQueue(queueName, Buffer.from(message), { persistent: false, replyTo: ackQueueResult.queue });
        
        if(!global._TESTING && global._TESTING != true) {
            console.log(`[✅] Messaged sended to RabbitMQ: [${queueName}]`);
        } 
    } catch (error) {
        console.error('Error sending message to RabbitMQ:', error);
        throw error;
    }
};

const rabbitMqACK = async (queueName) => {
    try {
        return await new Promise(async (resolve) => {
            await amqpChannel.consume(ackQueueResult.queue, async (msg) => {
                if(!global._TESTING && global._TESTING != true) {
                    console.log(`[✅] Messaged recived from RabbitMQ: [${ackQueueResult.queue}]`);
                } 

                resolve(msg.content.toString());
            }, { noAck: true });
        });
    } catch (error) {
        console.error('Error sending message to RabbitMQ:', error);
        throw error;
    }
};

const rabbitMqCloseChannel = async () => {
    try {
        if (amqpChannel) {
            await amqpChannel.close();
            amqpChannel = null;
        }
    } catch (error) {
        console.error("[❌] Error closing RabbitMQ channel:", error);
    }
};

const rabbitMqcloseConnection = async () => {
    try {
        if (amqpConnection) {
            await amqpConnection.close();
            amqpConnection = null;
        }
    } catch (error) {
        console.error('Error closing RabbitMQ connection:', error);
    }
};

export { rabbitMqConnect, rabbitMqACK, rabbitMqSendToQueue, rabbitMqCloseChannel, rabbitMqcloseConnection };
