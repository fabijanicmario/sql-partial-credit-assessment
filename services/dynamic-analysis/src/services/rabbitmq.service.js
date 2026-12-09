import amqp from 'amqplib';

class RabbitMQClient {
    constructor(rabbitMqUrl) {
        this.rabbitMqUrl = rabbitMqUrl;
        this.amqpConnection = null;
        this.amqpChannel = null;
        this.ackQueueResult = null;
        this.isConnected = false;
        this.reconnectTimer = null;
        this.isClosing = false;
        this.isClosed = false;
    }

    async connect() {
        try {
            if (this.isConnected) {
                console.log('[ℹ️] Already connected to RabbitMQ');
                return;
            }
            
            // Validate connection URL
            if (!this.rabbitMqUrl || !this.rabbitMqUrl.startsWith('amqp://')) {
                throw new Error('Invalid RabbitMQ URL format. Must start with amqp://');
            }

            const connectionOptions = {
                heartbeat: 60,  // Enable heartbeat with 60 seconds interval
                connection_timeout: 30000,  // 30 second timeout
                clientProperties: {
                    connection_name: 'c-dynamic-analysis'
                }
            };
            
            console.log(`[🔄] Attempting to connect to: ${this.rabbitMqUrl}`);
            
            // Add retry logic for initial connection
            let retryCount = 0;
            const maxRetries = 3;
            
            while (retryCount < maxRetries) {
                try {
                    this.amqpConnection = await amqp.connect(this.rabbitMqUrl, connectionOptions);
                    break; // Success, exit retry loop
                } catch (error) {
                    retryCount++;
                    console.log(`[⚠️] Connection attempt ${retryCount}/${maxRetries} failed:`, error.message);
                    
                    if (retryCount >= maxRetries) {
                        throw error; // Re-throw if all retries exhausted
                    }
                    
                    // Wait before retrying
                    await new Promise(resolve => setTimeout(resolve, 2000 * retryCount));
                }
            }
            console.log("[✅] AMQP connection established");
            
            this.amqpChannel = await this.amqpConnection.createChannel();
            console.log("[✅] AMQP channel created");
            
            // Set prefetch to limit unacknowledged messages
            await this.amqpChannel.prefetch(1);
            
            this.isConnected = true;

            // Setup connection event handlers
            this.amqpConnection.on('error', (err) => {
                console.error('[❌] RabbitMQ connection error:', err.message || err);
                this.isConnected = false;
                
                // Only attempt reconnection if not intentionally closed
                if (!this.isClosed) {
                    this.reconnect();
                }
            });
    
            this.amqpConnection.on('close', () => {
                console.log('[ℹ️] RabbitMQ connection closed');
                this.isConnected = false;
                
                // Only attempt reconnection if not intentionally closed
                if (!this.isClosed) {
                    console.log('[🚧] Connection closed unexpectedly. Attempting to reconnect...');
                    this.reconnect();
                }
            });

            console.log('[✅] Successfully connected to RabbitMQ');
        } catch (error) {
            this.isConnected = false;
            console.error('[❌] Error connecting to RabbitMQ:', error);
            console.error("[❌] Connection URL:", this.rabbitMqUrl);
            
            // Only attempt reconnection if not intentionally closed
            if (!this.isClosed) {
                this.reconnect();
            }
            throw error;
        }
    }

    reconnect() {
        // Clear any existing reconnect timer
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
        }
        
        // Set reconnect timer with exponential backoff
        const retryDelay = Math.min(5000 * Math.pow(2, this.reconnectAttempts || 0), 30000);
        this.reconnectAttempts = (this.reconnectAttempts || 0) + 1;
        
        this.reconnectTimer = setTimeout(async () => {
            console.log(`[⏳] Attempting to reconnect to RabbitMQ... (attempt ${this.reconnectAttempts})`);
            try {
                await this.connect();
                this.reconnectAttempts = 0; // Reset on successful connection
            } catch (error) {
                console.error('[❌] Failed to reconnect to RabbitMQ:', error.message || error);
                // Continue with exponential backoff
            }
        }, retryDelay);
    }

    async createAndListen(queueName, onMessageReceived) {
        if (!this.isConnected || !this.amqpChannel) {
            console.log('[⏳] Not connected to RabbitMQ. Connecting...');
            await this.connect();
        }

        try {
            // Assert the queue exists or create it
            await this.amqpChannel.assertQueue(queueName, { durable: true });
    
            // Start consuming messages from the queue
            this.amqpChannel.consume(queueName, async message => {
                if (message !== null) {
                    console.log(`[✅] Received message from ${queueName}`);
                    
                    try {
                        // Call the provided callback function
                        let response = await onMessageReceived(message.content.toString());
                
                        if (message.properties.replyTo) {
                            this.amqpChannel.sendToQueue(
                                message.properties.replyTo,
                                Buffer.from(JSON.stringify(response)),
                                { persistent: true }
                            );
                        }
                    } catch (error) {
                        console.error('[❌] Error processing message:', error);
                    } finally {
                        // Always acknowledge the message to prevent it from being redelivered
                        this.amqpChannel.ack(message);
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
        if (!this.isConnected || !this.amqpChannel) {
            console.log('[⏳] Not connected to RabbitMQ. Connecting...');
            await this.connect();
        }

        try {
            await this.amqpChannel.assertQueue(queueName, { durable: true });
            this.ackQueueResult = await this.amqpChannel.assertQueue('', { exclusive: true });
            this.amqpChannel.sendToQueue(queueName, Buffer.from(message), { 
                persistent: true, 
                replyTo: this.ackQueueResult.queue 
            });
            console.log(`[✅] Message sent to RabbitMQ: [${queueName}]`);
        } catch (error) {
            console.error('[❌] Error sending message to RabbitMQ:', error);
            throw error;
        }
    }

    async ack(queueName) {
        if (!this.isConnected || !this.amqpChannel) {
            console.log('[⏳] Not connected to RabbitMQ. Connecting...');
            await this.connect();
        }

        try {
            if (!this.ackQueueResult) {
                throw new Error('No acknowledgement queue available');
            }

            return await new Promise(async (resolve) => {
                await this.amqpChannel.consume(this.ackQueueResult.queue, async (msg) => {
                    if (msg) {
                        console.log(`[✅] Message received from RabbitMQ: [${this.ackQueueResult.queue}]`);
                        resolve(msg.content.toString());
                    } else {
                        console.warn('[⚠️] Null message received from acknowledgement queue');
                        resolve(null);
                    }
                }, { noAck: true });
            });
        } catch (error) {
            console.error('[❌] Error during acknowledgement process:', error);
            throw error;
        }
    }

    async isHealthy() {
        try {
            return this.isConnected && 
                   this.amqpConnection && 
                   this.amqpChannel && 
                   !this.amqpConnection.connection.destroyed;
        } catch (error) {
            return false;
        }
    }

    async closeConnection() {
        // If already closing or closed, don't try again
        if (this.isClosing) {
            console.log('[ℹ️] RabbitMQ resources already closing, skipping duplicate close');
            return;
        }

        this.isClosing = true; // Mark as in the process of closing
        this.isClosed = true;  // Mark as intentionally closed

        // Clear any reconnect timer
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        try {
            if (this.amqpChannel) {
                try {
                    console.log('[🔌] Closing RabbitMQ channel...');
                    await this.amqpChannel.close();
                    console.log('[✅] RabbitMQ channel closed');
                } catch (channelError) {
                    // Handle specific channel errors
                    if (channelError.message.includes('Channel closing')) {
                        console.log('[ℹ️] RabbitMQ channel already closing');
                    } else {
                        console.error('[⚠️] Error closing RabbitMQ channel:', channelError.message);
                    }
                }
                this.amqpChannel = null;
            }
            
            if (this.amqpConnection) {
                try {
                    console.log('[🔌] Closing RabbitMQ connection...');
                    await this.amqpConnection.close();
                    console.log('[✅] RabbitMQ connection closed');
                } catch (connectionError) {
                    // Handle specific connection errors
                    if (connectionError.message.includes('Connection closing')) {
                        console.log('[ℹ️] RabbitMQ connection already closing');
                    } else {
                        console.error('[⚠️] Error closing RabbitMQ connection:', connectionError.message);
                    }
                }
                this.amqpConnection = null;
            }
            
            this.isConnected = false;
            console.log('[✅] RabbitMQ resources successfully cleaned up');
        } catch (error) {
            console.error('[❌] Error during RabbitMQ cleanup:', error);
        } finally {
            // Force clean up references even if closing fails
            this.amqpChannel = null;
            this.amqpConnection = null;
            this.isConnected = false;
            this.isClosing = false; // Reset closing flag
        }
    }
}

export default RabbitMQClient;
