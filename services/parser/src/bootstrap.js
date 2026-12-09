// IMPORT
import Parser from "./models/parser.model.js";
import serviceConfig from "./config/env.config.js";
import { rabbitMqConnect, rabbitMqCreateAndListen } from "./services/rabbitmq.service.js";
import response from "./models/response.model.js";
import HealthCheck from "./services/healthcheck.service.js";
import { getBackbone } from "./services/backbone.service.js";
// RUN HEALTH CHECK
let _healthCheck = null;

import { config } from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

function replaceUtf8WithAscii(inputString) {
  // Common UTF-8 character mappings to ASCII
  const charMap = {
    'č': 'c',
    'ć': 'c',
    'š': 's',
    'đ': 'd',
    'ž': 'z',
    'Č': 'C',
    'Ć': 'C',
    'Š': 'S',
    'Đ': 'D',
    'Ž': 'Z',
    'ä': 'a',
    'ö': 'o',
    'ü': 'u',
    'ß': 'ss',
    'ñ': 'n',
    'á': 'a',
    'é': 'e',
    'í': 'i',
    'ó': 'o',
    'ú': 'u',
  };
  
  let result = inputString;
  result = result.replace(/[^\x00-\x7F]/g, (char) => charMap[char] || '');
  
  return result;
}

// FUNCTION: Process select tasks
async function process_select_tasks(_message) {
  if (_message !== null) {
    let _query = JSON.parse(_message);
    let _response = [];

    for (const element of _query) {
      let query = element.query;
      let parser = new Parser(replaceUtf8WithAscii(query));
      try {
        await parser.initialize();
  
        let _get_response = await parser.prepareAst();
  
        if (parser.error) {
          return response.error({ solution: element.name, message: "PARSING ERROR: " + parser.error, errors_from_parser: parser.error_message });
        }
        
        console.log("[✅] Parsed query for " + element.name + " successfully.");
        _response.push({ solution: element.name, result: _get_response });
      } catch (error) {
        return response.error({ solution: element.name, message: "PARSING ERROR: " + parser.error, errors_from_parser: parser.error_message });
      }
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
    const { amqp, parser_queue } = serviceConfig.rabbitMq;

    // Error handling
    if (!amqp) {
      throw new Error("[❌] RabbitMQ connection string not found in env.config.js");
    }

    if (!parser_queue) {
      throw new Error("[❌] RabbitMQ queue name not found in env.config.js");
    }

    // Procced with RabbitMQ
    await getBackbone(); 
    console.log("[✅] Backbone ready, starting listener...");

    await rabbitMqConnect(amqp);

    // Wait for acknowledgment
    return await rabbitMqCreateAndListen(parser_queue, process_select_tasks);
  } catch (error) {
    _healthCheck.close();
    console.log("[❌] Error message: " + error);
    //console.log(error.stack);
  }
}

// Load environment variables
// ENVIRONMENT VARIABLES
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(path.resolve(__dirname), "../.env");
config({ path: envPath });

// Debug mode
const debug = process.env.DEBUG?.includes("true") ? true || false : false;
if (debug) {
  global._debug = debug;
}

// Run main
main();
