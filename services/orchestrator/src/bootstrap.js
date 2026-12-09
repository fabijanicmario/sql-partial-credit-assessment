//*------------------------*//
// IMPORTS
import query_config from "./models/config.js";
import serviceConfig from "./config/env.config.js";
import StaticAnalysis from "./models/staticanalysis.js";
import RabbitMQ from "./services/rabbitmq.service.js";
import HealthCheck from "./services/healthcheck.service.js";

// RUN HEALTH CHECK
let _healthCheck = null;
let _mainRabbitMq = null;

//*------------------------*//

// FUNCTION: Process select tasks
async function process_select_query(_remaining, _config, _student_answer) {
  // Remove commented lines from student answer
  _student_answer = _student_answer.replace(/--.*?(\r\n|\n)/g, "");

  // Remove new lines from student answer
  _student_answer = _student_answer.replace(/\r\n|\n/g, " ");
  _student_answer = _student_answer.replace(/\s+/g, " ");

  // To Lower Case
  if (_config.analysis == 1 && _config.engine == "postgresql") {
    _student_answer = _student_answer.trim();
  } else {
    _student_answer = _student_answer.toLowerCase().trim();
  }

  // Validate student answer
  if (_student_answer == null || _student_answer == undefined || _student_answer.length == 0 || _student_answer == "") {
    return { points: 0, feedback: ["[⚠️ ] Student answer is empty"] };
  }

  // Check if student answer is not starting with SELECT
  if (!_student_answer.trim().toLowerCase().startsWith("se") && !_student_answer.trim().toLowerCase().startsWith("SE")) {
    return { points: 0, feedback: ["[🚧] Error: We currently only support SELECT"] };
  }

  // Prepare correct answer
  _config.correct_answer = _config.correct_answer.replace(/--.*?(\r\n|\n)/g, "");
  _config.correct_answer = _config.correct_answer.replace(/\r\n|\n/g, " ");
  _config.correct_answer = _config.correct_answer.replace(/\s+/g, " ");

  if (_config.analysis == 1 && _config.engine == "postgresql") {
    _config.correct_answer = _config.correct_answer.trim();
  } else {
    _config.correct_answer = _config.correct_answer.toLowerCase().trim();
  }
  
  if (_config.analysis == 1) {
    // Setup RabbitMQ connection
    const { amqp, dynamic_analysis_queue } = serviceConfig.rabbitMq;
    let rabbitMq = new RabbitMQ(amqp);

    try {
    // Send data to RabbitMQ and wait for acknowledgment
    await rabbitMq.connect();
    await rabbitMq.sendToQueue(dynamic_analysis_queue, JSON.stringify({ _config, _remaining, _student_answer }));

    let packagedData = JSON.parse(await rabbitMq.ack(dynamic_analysis_queue));

    await rabbitMq.closeChannel();
    await rabbitMq.closeConnection();

    if (packagedData.status != 200) {
      return { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }

    return packagedData.value;
    } catch (error) {
      console.error("[❌] Error in dynamic analysis:", error);
      await rabbitMq.closeChannel();
      await rabbitMq.closeConnection();
      return { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }
  } else if (_config.analysis == 2) {
    // Setup RabbitMQ connection
    const { amqp, static_analysis_queue } = serviceConfig.rabbitMq;
    let rabbitMq = new RabbitMQ(amqp);

    try {
    // Send data to RabbitMQ and wait for acknowledgment
    await rabbitMq.connect();
    await rabbitMq.sendToQueue(static_analysis_queue, JSON.stringify({ _config, _remaining, _student_answer }));

    let packagedData = JSON.parse(await rabbitMq.ack(static_analysis_queue));

    await rabbitMq.closeChannel();
    await rabbitMq.closeConnection();

    if (packagedData.status != 200) {
      return { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }

    return packagedData.value;
    } catch (error) {
      console.error("[❌] Error in static analysis:", error);
      await rabbitMq.closeChannel();
      await rabbitMq.closeConnection();
      return { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }
  } else {
    throw new Error("Analysis type not supported");
  }
}

//*------------------------*//

// FUNCTION: Run analysis
async function run_analysis(_user, _task, _config) {
  // Validate task
  let validatedTasks = [];
  if (_task.includes(_config["GENERAL_SETTINGS"]["task_code"])) {
    validatedTasks.push(_task);
  } else {
    console.error("Zadatak je krivo postavljen.");
    return null;
  }

  // Get task points
  let total_max_points = 0.0;
  let total_points_scored = 0.0;
  let task_feedback = {};

  // Prepare config
  let setting = new query_config(_config);
  total_max_points += setting.max_points;
  console.log("Grading task", setting.task_code);

  let taskToGrade = validatedTasks.find((taskStr) => taskStr.includes(setting.task_code));
  if (taskToGrade.length > 0) {
    let pattern = new RegExp("--.*?" + setting.task_code);

    taskToGrade = taskToGrade.replace(";", "");
    taskToGrade = taskToGrade.replace(pattern, "");

    try {
      task_feedback = await process_select_query(100, setting, taskToGrade);
    } catch (error) {
      console.error("[ERROR] An error occurred while grading this student answer");
      console.error(error);
      task_feedback = { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }

    let points_scored = setting.max_points * (task_feedback.points / 100);
    console.log(`TASK ${setting.task_code} GRADED, POINTS SCORED: ${points_scored}/${setting.max_points}`);
    return {
      user: _user.split(".")[0],
      task_code: setting.task_code,
      points_scored: points_scored + "/" + setting.max_points,
      task_feedback: task_feedback.feedback,
    };
  } else {
    console.log(`Task not found, points scored: 0.0/${setting.max_points}`);
  }
}

//*------------------------*//

// FUNCTION: Process select tasks
async function process_select_tasks(_message) {
  if (_message !== null) {
    try {
    // Parse
    let _query = JSON.parse(_message);

    // Prepare
    let _files = _query.dataFilesContent;
    let _config = _query.configTask[0];

    // Start timer
    console.time("startScript");

    // Use Promise.all with map to wait for all promises
    const results = await Promise.all(
      Object.keys(_files).map(async (key) => {
          try {
        // Attributes
        let user = key;
        let content = _files[key];

        // Process select tasks
            return await run_analysis(user, content, _config);
          } catch (error) {
            console.error(`[❌] Error processing task for user ${key}:`, error);
            return {
              user: key.split(".")[0],
              task_code: _config["GENERAL_SETTINGS"]["task_code"],
              points_scored: "0/" + _config["GENERAL_SETTINGS"]["max_points"],
              task_feedback: ["[❌] An error occurred while grading this student answer"],
            };
          }
      })
    );

    // End timer
    console.timeEnd("startScript");

    return results;
    } catch (error) {
      console.error("[❌] Error processing message:", error);
      return { error: "Failed to process message", details: error.message };
    }
  }
}

// FUNCTION: Graceful shutdown
async function gracefulShutdown(signal) {
  console.log(`[🔄] Received ${signal}. Starting graceful shutdown...`);
  
  try {
    if (_mainRabbitMq) {
      console.log("[🔄] Closing RabbitMQ connection...");
      await _mainRabbitMq.closeChannel();
      await _mainRabbitMq.closeConnection();
    }
    
    if (_healthCheck) {
      console.log("[🔄] Closing health check service...");
      _healthCheck.close();
    }
    
    console.log("[✅] Graceful shutdown complete");
    process.exit(0);
  } catch (error) {
    console.error("[❌] Error during graceful shutdown:", error);
    process.exit(1);
  }
}

// FUNCTION: Main with retry logic
async function main() {
  const maxRetries = 5;
  let retryCount = 0;

  while (retryCount < maxRetries) {
    try {
  _healthCheck = new HealthCheck();
      
    // Service Config
    const { amqp, sql_queue, parser_queue } = serviceConfig.rabbitMq;

    // Error handling
    if (!amqp) {
      throw new Error("RabbitMQ connection string not found in env.config.js");
    }

    if (!parser_queue || !sql_queue) {
      throw new Error("RabbitMQ queue name not found in env.config.js");
    }

      // Proceed with RabbitMQ
      _mainRabbitMq = new RabbitMQ(amqp, true); // Mark as persistent connection
      await _mainRabbitMq.connect();

      console.log("[✅] c-brain service started successfully");

    // Wait for acknowledgment
      return await _mainRabbitMq.createAndListen(sql_queue, process_select_tasks);
  } catch (error) {
      retryCount++;
      console.error(`[❌] Attempt ${retryCount}/${maxRetries} failed:`, error);
      
      if (_healthCheck) {
    _healthCheck.close();
        _healthCheck = null;
      }
      
      if (retryCount >= maxRetries) {
        console.error("[❌] Max retries reached. Exiting...");
        process.exit(1);
      }
      
      const delay = Math.min(5000 * Math.pow(2, retryCount - 1), 30000);
      console.log(`[🔄] Retrying in ${delay/1000}s...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

// Process signal handlers
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGUSR2', () => gracefulShutdown('SIGUSR2'));

main();

//*------------------------*//
