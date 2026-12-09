// IMPORT
import serviceConfig from "./config/env.config.js";
import getUserConfig from "./utils/configReader.js";
import prepareConfig from "./services/fileReaderService.js";
import RabbitMQ from "./services/rabbitmq.service.js";
import pgDatabase from "./models/pg.model.js";
import fs from "fs";
import alasql from 'alasql';

const FINAL_RESULTS_IDS = "./final_results.json";
const FILE_EXPORT_IDS = "./export_ids.json";
const FILE_ERROR_IDS = "./error_ids.json";
let arrayOfExportIds = [];
let arrayOfErrorIds = [];

let pg = null;
global._TESTING = true;
let arrayToFix = [];
let finalOtputArray = [];

let result = {
    success_cases: 0,
    failed_cases: 0,
};

// FUNCTION: GetDataFromDatabase
/* async function getDataFromDatabase() {
    // Load CSV content (as a string) from a file
    const csvData = fs.readFileSync('./src/database/data.csv', 'utf-8');

    const result = alasql(`
    SELECT *
    FROM CSV(?, {headers:true})
    `, [csvData]);

    return result;
} */

//FUNCTION: GetDataFromDatabase
async function getDataFromDatabase() {
    // Which tasks to grade: TASK_IDS="1,2" (comma-separated idtask values) or all tasks.
    // The study graded the FER tasks and the ABU tasks (idtask 812-889) in separate runs.
    const taskIds = (process.env.TASK_IDS || "")
        .split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
    const taskFilter = taskIds.length ? `AND task.idtask = ANY($1::bigint[])` : "";
    const params = taskIds.length ? [taskIds] : [];

    let query = `
    SELECT tograde.idtograde, tograde.studentsolution, task.correctsolution,
           tograde.teacherfeedback, tograde.teachergradedpoints, task.maxpoints, task.taskcode, task.engineid, task.tasksourceid
    FROM tograde
    INNER JOIN task ON tograde.taskid = task.idtask
    WHERE tograde.studentsolution IS NOT NULL
    ${taskFilter}
    ORDER BY tograde.idtograde ASC
`

    try {
        // Connect to PostgreSQL
        pg = new pgDatabase();
        await pg.connect();
        return await pg.executeQuery(query, params);
    } catch (error) {
        console.error("An error occurred:", error);
        throw error; // Re-throw to be handled in main function
    }
    // Note: Connection cleanup is handled in main function's finally block
}

// FUNCTION: Main
async function main(_userConfigFilePath) {
    let rabbitMq = null;
    try {
        // Delete existing files
        if (fs.existsSync(FINAL_RESULTS_IDS)) fs.unlinkSync(FINAL_RESULTS_IDS);
        if (fs.existsSync(FILE_EXPORT_IDS)) fs.unlinkSync(FILE_EXPORT_IDS);
        if (fs.existsSync(FILE_ERROR_IDS)) fs.unlinkSync(FILE_ERROR_IDS);

        // Service Config
        const { amqp, queue } = serviceConfig.rabbitMq;

        // User Config
        const config = getUserConfig(_userConfigFilePath);
        // CONFIG_JSON_PATH in the environment overrides config.yml (e.g. a calibrated configuration
        // from ../optimizer/results/best_configs/)
        if (process.env.CONFIG_JSON_PATH) config.paths.CONFIG_JSON_PATH = process.env.CONFIG_JSON_PATH;
        console.log(`Grading configuration: ${config.paths.CONFIG_JSON_PATH}`);

        // Get Data from Database
        const data = await getDataFromDatabase();

        // Initialize RabbitMQ connection once
        console.log("Connecting to RabbitMQ...");
        rabbitMq = new RabbitMQ(amqp, false);
        await rabbitMq.connect();
        console.log("RabbitMQ connected successfully");

        // Prepare timer
        console.time("Test duration");

        const splitIndex = Math.floor(data.length * 0.7);
        let currentIndex = 0;

        // Process Data
        for (const dt of data) {
            try {
                console.log(`Processing task ${currentIndex + 1}/${data.length}: ${dt.idtograde}`);
                
                // Read and Validate SQL Files
                const preparedObject = prepareConfig(dt.correctsolution, dt.studentsolution, dt.taskcode, dt.maxpoints, dt.engineid, config.paths.CONFIG_JSON_PATH);

                // Send to RabbitMQ (reuse existing connection)
                await rabbitMq.sendToQueue(queue, JSON.stringify(preparedObject));

                // Wait for acknowledgment with timeout
                const ackPromise = rabbitMq.ack(queue);
                const timeoutPromise = new Promise((_, reject) => {
                    setTimeout(() => reject(new Error("Timeout waiting for ack")), 480000);
                });
                
                let packagedData = await Promise.race([ackPromise, timeoutPromise]);
                let parsedData = JSON.parse(packagedData);

                console.log("---------------------------------------------");
                console.log("[📝] Solving task: ", dt.idtograde);
                console.log("[💬] Comments:");
                console.log("------------------");
                console.log("Solutions:");
                console.log([dt.correctsolution]);
                console.log([dt.studentsolution]);
                console.log("------------------");
                console.log("Teacher:");
                console.log([dt.teacherfeedback]);
                console.log("Grader:");
                console.log(parsedData[0].task_feedback);
                console.log("------------------");
                console.log("[📦] Points (Max Points - " + dt.maxpoints + "):");
                console.log("Teacher: " + dt.teachergradedpoints);
                console.log("Grader: " + parsedData[0].points_scored);
                console.log("------------------");
                console.log("---------------------------------------------");
                
                finalOtputArray.push({
                    idtograde: dt.idtograde,
                    train: currentIndex < splitIndex,
                    teacher_feedback: dt.teacherfeedback,
                    grader_feedback: parsedData[0].task_feedback.join(" | "),
                    max_points: dt.maxpoints,
                    teacher_points: dt.teachergradedpoints,
                    gradergradedpoints: (parsedData[0].points_scored.split("/")[0]),
                });

                let prepareScoredPoints = parseFloat(parsedData[0].points_scored.split("/")[0]);

                let checkIfThereIsIcon = false;
                for (let i = 0; i < parsedData[0].task_feedback.length; i++) {
                    if (parsedData[0].task_feedback[i].includes("⚠️")) {
                        checkIfThereIsIcon = true;
                        break;
                    }
                }

                if ((prepareScoredPoints > 0 || (prepareScoredPoints === 0 && dt.teachergradedpoints === 0)) && !checkIfThereIsIcon) {
                    arrayOfExportIds.push(dt.idtograde);
                } else {
                    arrayOfErrorIds.push(dt.idtograde);
                }

                if (dt.teachergradedpoints > 0 && prepareScoredPoints > 0) {
                    result.success_cases++;
                } else if (dt.teachergradedpoints === 0 && prepareScoredPoints === 0) {
                    result.success_cases++;
                } else {
                    result.failed_cases++;
                }

                currentIndex++;
            } catch (taskError) {
                console.error(`Error processing task ${dt.idtograde}:`, taskError);
                // Continue with next task
                currentIndex++;
            }
        }

        // Write to file
        console.log("Writing to file...");
        await fs.writeFileSync(FILE_EXPORT_IDS, JSON.stringify(arrayOfExportIds), "utf-8");
        await fs.writeFileSync(FILE_ERROR_IDS, JSON.stringify(arrayOfErrorIds), "utf-8");
        await fs.writeFileSync(FINAL_RESULTS_IDS, JSON.stringify(finalOtputArray), "utf-8");

        // End timer
        console.timeEnd("Test duration");
        console.log("[✅] Success cases: " + result.success_cases);
        console.log("[❌] Failed cases: " + result.failed_cases);
        console.log("----------------------");
    } catch (error) {
        console.error("An error occurred:", error);
    } finally {
        console.log("Cleaning up connections...");
        
        // Close RabbitMQ connection
        if (rabbitMq) {
            try {
                console.log("Closing RabbitMQ connection...");
                await rabbitMq.closeChannel();
                await rabbitMq.closeConnection();
                console.log("RabbitMQ connection closed");
            } catch (closeError) {
                console.error("Error closing RabbitMQ connection:", closeError);
            }
        }
        
        // Close PostgreSQL connection
        if (pg) {
            try {
                console.log("Disconnecting from PostgreSQL...");
                
                // Add timeout to prevent hanging
                await Promise.race([
                    pg.disconnect(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('PostgreSQL disconnect timeout')), 5000)
                    )
                ]);
                
                console.log("PostgreSQL connection closed");
            } catch (pgError) {
                console.error("Error closing PostgreSQL connection:", pgError.message);
                // Continue anyway - don't block the exit
            }
        }
        
        console.log("All connections closed. Exiting...");
        
        // Exit the process after cleanup is complete
        process.exit(0);
    }
}

main(process.env.RUNNER_CONFIG || "./config.yml");
