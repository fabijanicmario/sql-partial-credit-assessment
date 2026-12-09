// IMPORT
import serviceConfig from "./config/env.config.js";
import RabbitMQ from "./services/rabbitmq.service.js";
import response from "./models/response.model.js";
import HealthCheck from "./services/healthcheck.service.js";
import DynamicAnalysis from "./analysis.js";

// RUN HEALTH CHECK
let _healthCheck = null;
let _rabbitMq = null;

// FUNCTION: Graceful shutdown
async function gracefulShutdown(signal) {
  console.log(`[🛑] ${signal} signal received. Shutting down gracefully...`);
  
  // Set a timeout to force exit if graceful shutdown takes too long
  const forceExitTimeout = setTimeout(() => {
    console.error('[⚠️] Graceful shutdown timed out after 5 seconds, forcing exit');
    process.exit(1);
  }, 5000);
  
  try {
    // Close RabbitMQ connection if it exists
    if (_rabbitMq) {
      console.log('[🔌] Closing RabbitMQ connection...');
      try {
        await Promise.race([
          _rabbitMq.closeConnection(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('RabbitMQ close timeout')), 3000))
        ]);
        console.log('[✅] RabbitMQ connection closed successfully');
      } catch (error) {
        console.error('[❌] Error closing RabbitMQ connection:', error.message);
        // If connection is stuck, set to null to allow garbage collection
        _rabbitMq = null;
      }
    }
    
    // Close health check service if it exists
    if (_healthCheck) {
      console.log('[🔌] Closing health check service...');
      try {
        _healthCheck.close();
      } catch (error) {
        console.error('[❌] Error closing health check service:', error.message);
      }
    }
    
    // Clear the force exit timeout as we're exiting normally
    clearTimeout(forceExitTimeout);
    
    // Exit process
    console.log('[👋] Process terminated');
    process.exit(0);
  } catch (error) {
    console.error('[❌] Error during shutdown:', error);
    clearTimeout(forceExitTimeout);
    process.exit(1);
  }
}

// FUNCTION: Process select tasks
async function process_select_tasks(_message) {
  if (_message !== null) {
    let _query = JSON.parse(_message);
    let _response = {};

    try {
      let { _config, _remaining, _student_answer } = _query;
      let dynamicAnalysis = new DynamicAnalysis(_config);
      _response = await dynamicAnalysis.grade(_remaining, _student_answer);
      DynamicAnalysis.feedbackList = [];
      
      // Log the response type for debugging
      if (_response.points === "0" && _response.feedback && _response.feedback.some(f => f.includes('Syntax error') || f.includes('exceeded 40 seconds'))) {
        console.log("[🚫] Returning immediate failure response to RabbitMQ");
      }
      
    } catch (error) {
      console.log("[❌] Error message: " + error);
      console.log(error.stack);
      return response.error("Error occurred while grading this student answer");
    }

    console.log("[✅] Parsed all queries successfully.");
    return response.success(_response);
  }
}

// FUNCTION: Main
async function main() {
  _healthCheck = new HealthCheck();
  try {
    // Service Config
    const { amqp, dynamic_analysis_queue } = serviceConfig.rabbitMq;

    // Error handling
    if (!amqp) {
      throw new Error("[❌] RabbitMQ connection string not found in env.config.js");
    }

    if (!dynamic_analysis_queue) {
      throw new Error("[❌] RabbitMQ queue name not found in env.config.js");
    }

    // Procced with RabbitMQ
    _rabbitMq = new RabbitMQ(amqp);
    await _rabbitMq.connect();

    // Register shutdown handlers
    process.on('SIGINT', gracefulShutdown);
    process.on('SIGTERM', gracefulShutdown);
    process.on('SIGUSR2', gracefulShutdown); // for Nodemon restarts

    // Uncaught exception handler
    process.on('uncaughtException', async (error) => {
      console.error('[❌] Uncaught Exception:', error);
      await gracefulShutdown('UNCAUGHT_EXCEPTION');
    });

    // Unhandled rejection handler
    process.on('unhandledRejection', async (reason, promise) => {
      console.error('[❌] Unhandled Rejection at:', promise, 'reason:', reason);
      await gracefulShutdown('UNHANDLED_REJECTION');
    });

    // Wait for acknowledgment
    return await _rabbitMq.createAndListen(dynamic_analysis_queue, process_select_tasks);
  } catch (error) {
    console.log("[❌] Error message: " + error);
    console.log(error.stack);
    await gracefulShutdown('STARTUP_ERROR');
  }
}

// Run main
main();
