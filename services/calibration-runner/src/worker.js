// worker.js
import { parentPort } from "worker_threads";
import { prepareConfig } from "./services/fileReaderService.js";
import RabbitMQ from "./services/rabbitmq.service.js";

// Persistent RabbitMQ connection per worker
let persistentRabbitMq = null;
let isShuttingDown = false;

// Initialize persistent connection
async function initializePersistentConnection(amqp, isGAMode) {
    if (!persistentRabbitMq && !isShuttingDown) {
        try {
            // ISPRAVAK: RabbitMQClient prima samo (url, isPersistent) - stari poziv s 4 argumenta je
            // tiho postavljao isPersistent na 'false' (drugi argument), pa se veza nikad nije sama obnavljala.
            persistentRabbitMq = new RabbitMQ(amqp, true);
            await persistentRabbitMq.connect();
        } catch (error) {
            console.error("[Worker] Failed to initialize persistent RabbitMQ connection:", error);
            persistentRabbitMq = null;
            throw error;
        }
    }
    return persistentRabbitMq;
}

parentPort.on("message", async (taskData) => {
    const running_shell = taskData.running_shell;
    const isGAMode = taskData.isGAMode;
    
    try {
        // Handle shutdown signal
        if (taskData.action === 'shutdown') {
            isShuttingDown = true;
            if (persistentRabbitMq) {
                try {
                    await persistentRabbitMq.closeChannel();
                    await persistentRabbitMq.closeConnection();
                    persistentRabbitMq = null;
                } catch (closeError) {
                    console.error("[Worker] Error closing persistent connection during shutdown:", closeError);
                }
            }
            parentPort.postMessage({ message: "shutdown_complete" });
            return;
        }

        if (running_shell == false && !isGAMode) {
            console.log(`[Worker] Preparing configuration for togradeid: ${taskData.idtograde}`);
        }

        const preparedObject = prepareConfig(
            taskData.correctsolution,
            taskData.studentsolution,
            taskData.taskcode,
            taskData.maxpoints,
            taskData.taskConfigJson
        );

        // Use persistent connection (initialize if needed)
        const rabbitMq = await initializePersistentConnection(taskData.amqp, isGAMode);
        
        await rabbitMq.sendToQueue(taskData.queue, JSON.stringify(preparedObject));
        let packagedData = await rabbitMq.ack(taskData.queue);
        let parsedData;
        let defaulted = false; // true ako odgovor ocjenjivača nije stvaran (prazan/neispravan/bez bodova)
        let defaultReason = null; // razlog kad je defaulted === true (bootstrap.js ovo zbraja u log.txt)
        
        // Validate and parse the response safely
        try {
            if (!packagedData || packagedData.trim() === '') {
                throw new Error('Empty response from RabbitMQ');
            }
            parsedData = JSON.parse(packagedData);

            // Validate the parsed data structure
            if (!parsedData || !Array.isArray(parsedData) || parsedData.length === 0 || !parsedData[0]) {
                throw new Error('Invalid response structure from RabbitMQ');
            }
            
            // Ensure points_scored exists
            if (!parsedData[0].points_scored) {
                console.warn(`[Worker] Missing points_scored in response for task ${taskData.idtograde}, using default`);
                parsedData[0].points_scored = "0/" + taskData.maxpoints;
                defaulted = true;
                defaultReason = "missing_points_scored";
            } else if (!/^-?\d+(\.\d+)?\s*\/\s*-?\d+(\.\d+)?$/.test(String(parsedData[0].points_scored).trim())) {
                console.warn(`[Worker] Unexpected points_scored format '${parsedData[0].points_scored}' for task ${taskData.idtograde}`);
                defaulted = true;
                defaultReason = "unexpected_points_scored_format";
            }
            
        } catch (parseError) {
            console.error(`[Worker] JSON parse error for task ${taskData.idtograde}:`, parseError.message);
            console.error(`[Worker] Raw response:`, packagedData);
            
            // Create a default response structure
            defaulted = true;
            defaultReason = `parse_error: ${parseError.message}`;
            parsedData = [{
                points_scored: "0/" + taskData.maxpoints,
                task_feedback: ["Error: Invalid response from grading system"]
            }];
        }

        if (running_shell == false && !isGAMode) {
            console.log("---------------------------------------------");
            console.log(`[Worker] [📝] Solving task: ${taskData.idtograde}`);
            console.log(`[Worker] [📦] Points (Max Points - ${taskData.maxpoints}):`);
            console.log(`[Worker] Teacher: ${taskData.teachergradedpoints}`);
            console.log(`[Worker] Grader: ${parsedData[0].points_scored}`);
            console.log("---------------------------------------------");
        }

        let prepareScoredPointsStatic = parseInt(parsedData[0].points_scored.split("/")[0]);
        if (isNaN(prepareScoredPointsStatic)) {
            prepareScoredPointsStatic = 0;
        }

        let calculation = parseFloat((prepareScoredPointsStatic / taskData.maxpoints) * 100);
        if (isNaN(calculation)) {
            calculation = 0;
        }

        let graderPoint = parsedData[0].points_scored.split("/");
        const graderValue = parseFloat(graderPoint[0]);
        const actualValue = parseFloat(taskData.teachergradedpoints);
        if (isNaN(graderValue) || isNaN(actualValue)) {
            defaulted = true;
            defaultReason = defaultReason || `nan_value (points_scored='${parsedData[0].points_scored}', teachergradedpoints='${taskData.teachergradedpoints}')`;
        }

        // Validate the response before sending
        const response = {
            message: "done",
            actualValue: isNaN(actualValue) ? 0 : actualValue,
            graderValue: isNaN(graderValue) ? 0 : graderValue,
            maxPoints: taskData.maxpoints,
            defaulted, // NOVO: bootstrap.js takve rezultate ne ubraja u MSE
            defaultReason, // NOVO: zasto je defaulted true (bootstrap.js zbraja u log.txt)
        };

        parentPort.postMessage(response);
        
    } catch (error) {
        if (running_shell == false && !isGAMode) {
            console.error(`[Worker] Error processing togradeid ${taskData.idtograde}:`, error);
        }
        
        // If connection failed, reset persistent connection for retry
        if (/connection|ECONNRESET/i.test(error.message || "")) {
            persistentRabbitMq = null;
        }
        
        // errorReason se šalje uvijek (i u GA načinu rada), da bootstrap.js može zbrojiti stvaran uzrok u log.txt
        parentPort.postMessage({
            message: "error", actualValue: null, graderValue: null,
            errorReason: `${error.name || "Error"}: ${error.message || "unknown"}`,
        });
    }
    // Note: NO finally block - we keep the persistent connection alive
});
