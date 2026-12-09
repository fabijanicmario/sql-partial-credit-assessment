import amqp from "amqplib";

const CONNECT_RETRIES = 10;
const CONNECT_RETRY_DELAY_MS = 5000;

class RabbitMQClient {
    constructor(rabbitMqUrl, running_shell = true) {
        this.rabbitMqUrl = rabbitMqUrl;
        this.amqpConnection = null;
        this.amqpChannel = null;
        this.ackQueueResult = null;
        this.running_shell = running_shell;
        this._shuttingDown = false;
    }

    async connect(retries = CONNECT_RETRIES) {
        const connectionOptions = {
            heartbeat: 60,
            connection_timeout: 60000,
            frame_max: 131072,
        };

        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                console.log(`[🔄] Attempting to connect to: ${this.rabbitMqUrl} (attempt ${attempt}/${retries})`);
                this.amqpConnection = await amqp.connect(this.rabbitMqUrl, connectionOptions);
                console.log("[✅] AMQP connection established");

                this.amqpChannel = await this.amqpConnection.createChannel();
                console.log("[✅] AMQP channel created");

                await this.amqpChannel.prefetch(1);

                this.amqpConnection.on("error", (err) => {
                    if (this._shuttingDown) return;
                    console.error("[❌] Connection error:", err);
                    console.error('[💀] Killing Docker container due to connection failure');
                    process.exit(1);
                });

                this.amqpConnection.on("close", () => {
                    if (this._shuttingDown) return;
                    console.error("[❌] Connection closed unexpectedly");
                    console.error('[💀] Killing Docker container due to connection close');
                    process.exit(1);
                });

                this.amqpChannel.on("error", (err) => {
                    if (this._shuttingDown) return;
                    console.error("[❌] Channel error:", err);
                    console.error('[💀] Killing Docker container due to channel error');
                    process.exit(1);
                });

                this.amqpChannel.on("close", () => {
                    if (this._shuttingDown) return;
                    console.error("[❌] Channel closed unexpectedly");
                    console.error('[💀] Killing Docker container due to channel close');
                    process.exit(1);
                });

                return;
            } catch (error) {
                console.error(`[❌] Error connecting to RabbitMQ (attempt ${attempt}/${retries}):`, error.message);
                if (attempt === retries) {
                    console.error("[❌] Connection URL:", this.rabbitMqUrl);
                    console.error('[💀] All connection attempts exhausted. Exiting.');
                    process.exit(1);
                }
                console.log(`[⏳] Retrying in ${CONNECT_RETRY_DELAY_MS / 1000}s...`);
                await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_DELAY_MS));
            }
        }
    }

    // Remove reconnect method entirely since we're not reconnecting
    // reconnect() { ... }

    async createAndListen(queueName, onMessageReceived) {
        try {
            // Assert the queue exists or create it
            await this.amqpChannel.assertQueue(queueName, { durable: true });

            // Start consuming messages from the queue
            this.amqpChannel.consume(
                queueName,
                async (message) => {
                    if (message !== null) {
                        if (this.running_shell == false) {
                            //console.log(`[✅] Received message from ${queueName}`);
                        }

                        // Call the provided callback function
                        let response = await onMessageReceived(message.content.toString());

                        this.amqpChannel.sendToQueue(message.properties.replyTo, Buffer.from(JSON.stringify(response)), { persistent: true });

                        // Acknowledge the message
                        this.amqpChannel.ack(message);
                    }
                },
                { noAck: false }
            );

            if (this.running_shell == false) {
                //console.log(`[⏳] Listening for messages on ${queueName}...`);
            }
        } catch (error) {
            //console.error("[❌] Error in creating or listening on the queue:", error);
            throw error;
        }
    }

    async sendToQueue(queueName, message) {
        try {
            await this.amqpChannel.assertQueue(queueName, { durable: true });
            this.ackQueueResult = await this.amqpChannel.assertQueue("", { exclusive: true });
            this.amqpChannel.sendToQueue(queueName, Buffer.from(message), { persistent: true, replyTo: this.ackQueueResult.queue });

            if (this.running_shell == false) {
                //console.log(`[✅] Messaged sended to RabbitMQ: [${queueName}]`);
            }
        } catch (error) {
            //console.error("[❌] Error sending message to RabbitMQ:", error);
            throw error;
        }
    }

    async ack(queueName, timeout = 6000000) {
        try {
            return await new Promise(async (resolve, reject) => {
                // Start the timer for the timeout
                const timer = setTimeout(() => {
                    reject(new Error(`Timeout waiting for a message from queue: ${queueName}`));
                }, timeout);

                // Consume from the queue
                await this.amqpChannel.consume(
                    this.ackQueueResult.queue,
                    async (msg) => {
                        // Clear the timeout once the message is received
                        clearTimeout(timer);

                        if (!this.running_shell) {
                            //console.log(`[✅] Message received from RabbitMQ: [${this.ackQueueResult.queue}]`);
                        }

                        resolve(msg.content.toString());
                    },
                    { noAck: true }
                );
            });
        } catch (error) {
            //console.error("[❌] Error receiving message from RabbitMQ:", error);
            throw error;
        }
    }

    async closeConnection() {
        this._shuttingDown = true;
        try {
            await this.amqpConnection.close();
        } catch (_) {}
    }

    async closeChannel() {
        this._shuttingDown = true;
        try {
            await this.amqpChannel.close();
        } catch (_) {}
    }
}

export default RabbitMQClient;
