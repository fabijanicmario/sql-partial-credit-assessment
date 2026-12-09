import amqp from 'amqplib';

class RabbitMQClient {
    constructor(rabbitMqUrl, isPersistent = false) {
        this.rabbitMqUrl = rabbitMqUrl;
        this.amqpConnection = null;
        this.amqpChannel = null;
        this.ackQueueResult = null;
        this.isConnecting = false;
        this.isPersistent = isPersistent;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;
        this.reconnectDelay = 5000;
        this.isReconnecting = false;
        this.queueName = null;
        this.messageHandler = null;
    }

    async connect() {
        if (this.isConnecting) {
            console.log('[⏳] Connection already in progress...');
            return;
        }

        this.isConnecting = true;
        
        try {
            await this.cleanup();
            
            const connectionOptions = {
                heartbeat: 60,
                connection_timeout: 60000,
                frame_max: 131072,
                clientProperties: {
                    connection_name: 'c-parser'
                }
            };
            
            console.log(`[🔄] Attempting to connect to: ${this.rabbitMqUrl}`);
            this.amqpConnection = await amqp.connect(this.rabbitMqUrl, connectionOptions);
            console.log("[✅] AMQP connection established");
            
            this.amqpChannel = await this.amqpConnection.createChannel();
            console.log("[✅] AMQP channel created");
            
            await this.amqpChannel.prefetch(1);
            
            this.reconnectAttempts = 0;

            this.amqpConnection.on('error', (err) => {
                console.error('[❌] Connection error:', err.message);
                if (this.isPersistent && !this.isReconnecting) {
                    this.scheduleReconnect();
                }
            });

            this.amqpConnection.on('close', () => {
                console.log('[❌] Connection closed');
                if (this.isPersistent && !this.isReconnecting) {
                    this.scheduleReconnect();
                }
            });

            this.isConnecting = false;

        } catch (error) {
            this.isConnecting = false;
            console.error('[❌] Error connecting to RabbitMQ:', error.message);
            if (this.isPersistent) {
                this.scheduleReconnect();
            } else {
                throw error;
            }
        }
    }

    scheduleReconnect() {
        if (this.isReconnecting) return;
        
        this.reconnectAttempts++;
        
        if (this.reconnectAttempts > this.maxReconnectAttempts) {
            console.error(`[💀] Max reconnect attempts (${this.maxReconnectAttempts}) exceeded. Exiting...`);
            process.exit(1);
        }

        const delay = Math.min(this.reconnectDelay * this.reconnectAttempts, 30000);
        console.log(`[🔄] Reconnecting in ${delay/1000}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
        
        this.isReconnecting = true;
        
        setTimeout(async () => {
            this.isReconnecting = false;
            this.amqpConnection = null;
            this.amqpChannel = null;
            
            try {
                await this.connect();
                if (this.queueName && this.messageHandler) {
                    console.log('[🔄] Re-registering message listener...');
                    await this.createAndListen(this.queueName, this.messageHandler);
                }
            } catch (err) {
                console.error('[❌] Reconnect failed:', err.message);
            }
        }, delay);
    }

    async cleanup() {
        try {
            if (this.amqpChannel) {
                await this.amqpChannel.close();
                this.amqpChannel = null;
            }
        } catch (error) {
            console.error('[⚠️] Error closing channel:', error);
        }

        try {
            if (this.amqpConnection) {
                await this.amqpConnection.close();
                this.amqpConnection = null;
            }
        } catch (error) {
            console.error('[⚠️] Error closing connection:', error);
        }
    }

    async createAndListen(queueName, onMessageReceived) {
        try {
            if (!this.amqpChannel) {
                throw new Error('No active channel. Connection may have failed.');
            }

            this.queueName = queueName;
            this.messageHandler = onMessageReceived;

            await this.amqpChannel.assertQueue(queueName, { durable: true });
    
            this.amqpChannel.consume(queueName, async message => {
                if (message !== null) {
                    console.log(`[✅] Received message from ${queueName}`);
                    
                    try {
                        let response = await onMessageReceived(message.content.toString());
            
                        this.amqpChannel.sendToQueue(
                            message.properties.replyTo,
                            Buffer.from(JSON.stringify(response)),
                            { persistent: true }
                        );
    
                        this.amqpChannel.ack(message);
                    } catch (error) {
                        console.error('[❌] Error processing message:', error);
                        this.amqpChannel.nack(message, false, true);
                    }
                }
            }, { noAck: false });        
    
            console.log(`[⏳] Listening for messages on ${queueName}...`);
        } catch (error) {
            console.error('[❌] Error in creating or listening on the queue:', error);
            throw error;
        }
    }

    async sendToQueue(queueName, message) {
        try {
            if (!this.amqpChannel) {
                throw new Error('No active channel. Connection may have failed.');
            }

            await this.amqpChannel.assertQueue(queueName, { durable: true });
            this.ackQueueResult = await this.amqpChannel.assertQueue('', { exclusive: true });
            this.amqpChannel.sendToQueue(queueName, Buffer.from(message), { persistent: true, replyTo: this.ackQueueResult.queue });
            console.log(`[✅] Message sent to RabbitMQ: [${queueName}]`);
        } catch (error) {
            console.error('[❌] Error sending message to RabbitMQ:', error);
            throw error;
        }
    }

    async ack(queueName) {
        try {
            if (!this.amqpChannel || !this.ackQueueResult) {
                throw new Error('No active channel or ack queue. Connection may have failed.');
            }

            return await new Promise(async (resolve, reject) => {
                const timeout = setTimeout(() => {
                    reject(new Error('Acknowledgment timeout - parser service may be overloaded or under attack'));
                }, 60000); // 60 second timeout - allows for complex parsing but prevents DoS

                await this.amqpChannel.consume(this.ackQueueResult.queue, async (msg) => {
                    clearTimeout(timeout);
                    console.log(`[✅] Message received from RabbitMQ: [${this.ackQueueResult.queue}]`);
                    resolve(msg.content.toString());
                }, { noAck: true });
            });
        } catch (error) {
            console.error('[❌] Error waiting for acknowledgment:', error);
            throw error;
        }
    }

    async closeConnection() {
        try {
            console.log("---------------------------------------------");
            console.log("Closing RabbitMQ connection...");
            console.log("---------------------------------------------");
            if (this.amqpChannel) {
                await this.amqpChannel.close();
                this.amqpChannel = null;
            }
            if (this.amqpConnection) {
                await this.amqpConnection.close();
                this.amqpConnection = null;
            }
        } catch (error) {
            console.error('[❌] Error closing RabbitMQ connection:', error);
        }
    }
}

// Global instance for maintaining compatibility with existing functional interface
let globalRabbitMQClient = null;

// Exported functions to maintain compatibility
const rabbitMqConnect = async (rabbitMqUrl) => {
    globalRabbitMQClient = new RabbitMQClient(rabbitMqUrl, true); // Mark as persistent for main service
    return await globalRabbitMQClient.connect();
};

const rabbitMqCreateAndListen = async (queueName, onMessageReceived) => {
    if (!globalRabbitMQClient) {
        throw new Error('RabbitMQ not connected. Call rabbitMqConnect first.');
    }
    return await globalRabbitMQClient.createAndListen(queueName, onMessageReceived);
};

const rabbitMqSendToQueue = async (queueName, message) => {
    if (!globalRabbitMQClient) {
        throw new Error('RabbitMQ not connected. Call rabbitMqConnect first.');
    }
    return await globalRabbitMQClient.sendToQueue(queueName, message);
};

const rabbitMqACK = async (queueName) => {
    if (!globalRabbitMQClient) {
        throw new Error('RabbitMQ not connected. Call rabbitMqConnect first.');
    }
    return await globalRabbitMQClient.ack(queueName);
};

const rabbitMqcloseConnection = async () => {
    if (globalRabbitMQClient) {
        await globalRabbitMQClient.closeConnection();
        globalRabbitMQClient = null;
    }
};

export { rabbitMqConnect, rabbitMqACK, rabbitMqSendToQueue, rabbitMqCreateAndListen, rabbitMqcloseConnection };
