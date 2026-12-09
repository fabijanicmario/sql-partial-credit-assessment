// IMPORT
import serviceConfig from "../src/config/env.config.js";
import getUserConfig from "../src/utils/configReader.js";
import prepareConfig from "../src/services/fileReaderService.js";
import { rabbitMqConnect, rabbitMqACK, rabbitMqSendToQueue, rabbitMqcloseConnection } from "../src/services/rabbitMqService.js";
import pgDatabase from "../src/models/pg.model.js";

let pg = null;
global._TESTING = true;
let arrayToFix = [];

let result = {
  success_cases: 0,
  failed_cases: 0,
};

// FUNCTION: GetDataFromDatabase
async function getDataFromDatabase() {
  let data = [];
  let query = `
  SELECT tograde.idtograde, tograde.studentsolution, task.correctsolution, tograde.teacherfeedback, tograde.teachergradedpoints, task.maxpoints
	FROM tograde INNER JOIN task ON 
	tograde.taskid=task.idtask WHERE tograde.studentsolution IS NOT NULL AND tograde.idtograde BETWEEN 8134 AND 8400
	ORDER BY tograde.idtograde ASC;
    `;

  try {
    // Connect to PostgreSQL
    pg = new pgDatabase();
    await pg.connect();
    data = await pg.executeQuery(query);
  } catch (error) {
    console.error("An error occurred:", error);
  } finally {
  }

  return data;
}

// FUNCTION: Main
async function main(_userConfigFilePath) {
  try {
    // Service Config
    const { amqp, queue } = serviceConfig.rabbitMq;

    // User Config
    const config = getUserConfig(_userConfigFilePath);

    // Get Data from Database
    const data = await getDataFromDatabase();

    // Prepare timer
    console.time("Test duration");

    // Process Data
    for (const dt of data) {
      // Read and Validate SQL Files
      const preparedObject = prepareConfig(dt.correctsolution, dt.correctsolution, dt.taskcode, dt.maxpoints, config.paths.CONFIG_JSON_PATH);

      // Procced with RabbitMQ
      await rabbitMqConnect(amqp);
      await rabbitMqSendToQueue(queue, JSON.stringify(preparedObject));

      // Wait for acknowledgment
      let packagedData = await rabbitMqACK(queue);
      let parsedData = JSON.parse(packagedData);

      if (parsedData[0].task_feedback.length === 0 || parsedData[0].task_feedback[0].includes("[🚧] Error")) {
        console.log("----------------------");
        console.log("[✅] ID: " + dt.idtograde + " - Test passed!");
        console.log("----------------------");
        result.success_cases++;
      } else {
        console.log("----------------------");
        console.log("[❌] ID: " + dt.idtograde + " - Test failed!");
        console.log("[❌] Returned: " + parsedData[0].task_feedback);
        console.log("----------------------");
        result.failed_cases++;
      }
      await rabbitMqcloseConnection(queue);
    }

    // End timer
    console.timeEnd("Test duration");
    console.log("[✅] Success cases: " + result.success_cases);
    console.log("[❌] Failed cases: " + result.failed_cases);
    console.log("----------------------");
  } catch (error) {
    console.error("An error occurred:", error);
  } finally {
    // Exit process
    process.exit(0);
  }
}

main("./config.yml");
