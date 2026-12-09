// IMPORT
import StaticAnalysis from "./analysis.js";
import serviceConfig from "./config/env.config.js";
import RabbitMQ from "./services/rabbitmq.service.js";
import response from "./models/response.model.js";
import HealthCheck from "./services/healthcheck.service.js";

// RUN HEALTH CHECK
let _healthCheck = null;

// FUNCTION: Process select tasks
async function process_select_tasks(_message) {
  if (_message !== null) {
    let _query = JSON.parse(_message);
    let _response = {};

    try {
      let { _config, _remaining, _student_answer } = _query;
      let staticAnalysis = new StaticAnalysis(_config);
      _response = await staticAnalysis.grade(_remaining, _student_answer);
      StaticAnalysis.feedbackList = [];
    } catch (error) {
      console.log("[❌] Error message: " + error);
      console.log(error.stack);
      return response.error("Error occurred while grading this student answer");
    }
    
    console.log("[✅] Parsed all queries successfully.")
    return response.success(_response);
  }
}

// FUNCTION: Main
async function main() {
  _healthCheck = new HealthCheck();
  try {
    // Service Config
    const { amqp, static_analysis_queue } = serviceConfig.rabbitMq;

    // Error handling
    if (!amqp) {
      throw new Error("[❌] RabbitMQ connection string not found in env.config.js");
    }

    if (!static_analysis_queue) {
      throw new Error("[❌] RabbitMQ queue name not found in env.config.js");
    }

    // Procced with RabbitMQ - mark as persistent since this is the main listening service
    let rabbitMq = new RabbitMQ(amqp, true);
    await rabbitMq.connect();

    // Wait for acknowledgment
    return await rabbitMq.createAndListen(static_analysis_queue, process_select_tasks);
  } catch (error) {
    _healthCheck.close();
    console.log("[❌] Error message: " + error);
    console.log(error.stack);
  }
}

// Run main
main();
