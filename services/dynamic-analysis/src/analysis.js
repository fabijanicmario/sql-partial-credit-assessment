// Import necessary configurations, services, and utility functions
import { uniq } from "./utils/grading.utils.js";
import { getDatabaseConnection } from "./models/connection.db.model.js";

// Import grading functions
import { gradeConstructionSection } from "./grading/construction.grading.js";
import { gradeDataSection } from "./grading/data.grading.js";

// Function to prepare answers for grading
function prepareAnswerForGrading(answer, timestamp) {

  // If timestamp is empty, return current time in format 'YYYY-MM-DDTHH:MM:SS'
  if (!timestamp) {
    const now = new Date();
    timestamp = now.toISOString();
    timestamp = timestamp.split(".")[0];
  } 

  // Replace current with custom_now()
  answer = answer.replace(/current_date/g, `custom_now('${timestamp}')::DATE`);
  answer = answer.replace(/CURRENT_DATE/g, `custom_now('${timestamp}')::DATE`);
  answer = answer.replace(/current_timestamp/g, `custom_now('${timestamp}')::TIMESTAMP`);
  answer = answer.replace(/CURRENT_TIMESTAMP/g, `custom_now('${timestamp}')::TIMESTAMP`);
  
  // Fix common syntax error: "not ':'%column" -> "NOT column LIKE '%:%'"
  answer = answer.replace(/not\s+['"]([^'"]+)['"]%([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*)/gi, 
    (match, literal, column) => {
      console.log(`[🔧] Fixed syntax: "${match}" -> "NOT ${column} LIKE '%${literal}%'"`);
      return `NOT ${column} LIKE '%${literal}%'`;
    });

  console.log("---------------------------------------------");
  console.log(answer);
  console.log("---------------------------------------------");
  
  return answer;
}

// Function to check if error is a syntax error that shouldn't be retried
function isSyntaxError(error) {
  const syntaxErrorPatterns = [
    // True syntax errors that indicate malformed SQL
    /syntax error/i,
    /invalid syntax/i,
    /parse error/i,
    /parsing failed/i,
    /malformed/i,
    /unexpected token/i,
    /unexpected end of input/i,
    
    // PostgreSQL specific syntax errors
    /near ".*": syntax error/i,
    
    // MySQL specific syntax errors
    /you have an error in your sql syntax/i,
    
    // SQL Server specific syntax errors
    /incorrect syntax near/i,
    /must declare the scalar variable/i,
    
    // SQLite specific syntax errors
    /near ".*": syntax error/i,
    
    // Reserved keyword errors (true syntax issues)
    /reserved keyword/i
  ];
  
  const errorMessage = error.message || error.toString();
  return syntaxErrorPatterns.some(pattern => pattern.test(errorMessage));
}

// Function to handle immediate failures (syntax errors, timeouts)
function handleImmediateFailure(error, queryType, query) {
  console.log(`[❌] ${queryType} failed with immediate failure condition:`);
  console.log(`[📝] Query: ${query}`);
  console.log(`[⚠️] Error: ${error.message}`);
  
  if (isSyntaxError(error)) {
    console.log(`[🚫] Syntax error detected - giving zero points immediately`);
    return {
      points: "0",
      feedback: [`${queryType}: Syntax error in SQL query. ${error.message}`],
      immediate_failure: true
    };
  }
  
  if (error.message && error.message.includes('timed out after')) {
    console.log(`[🚫] Query timeout detected - giving zero points immediately`);
    return {
      points: "0", 
      feedback: [`${queryType}: Query execution timed out. Query is too slow or inefficient.`],
      immediate_failure: true
    };
  }
  
  return null; // Not an immediate failure, can retry
}

// Retry function with exponential backoff for database operations
async function retryDatabaseOperation(operation, operationName, maxRetries = 2, timeoutMs = 80000, query = null) {
  let lastError;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[🔄] ${operationName} - Attempt ${attempt}/${maxRetries}`);
      
      // Wrap operation with timeout
      const result = await Promise.race([
        operation(),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error(`${operationName} timed out after ${timeoutMs}ms`)), timeoutMs)
        )
      ]);
      
      if (attempt > 1) {
        console.log(`[✅] ${operationName} succeeded on attempt ${attempt}`);
      }
      
      return result;
    } catch (error) {
      lastError = error;
      console.log(`[⚠️] ${operationName} failed on attempt ${attempt}: ${error.message}`);
      
      // Check for immediate failure conditions (syntax errors, timeouts)
      if (query && (isSyntaxError(error) || (timeoutMs <= 1200000 && error.message.includes('timed out')))) {
        const immediateFailure = handleImmediateFailure(error, operationName, query);
        if (immediateFailure) {
          throw Object.assign(error, { immediate_failure: immediateFailure });
        }
      }
      
      // Don't wait after the last attempt
      if (attempt < maxRetries) {
        // Exponential backoff: 1s, 2s, 4s, 8s
        const waitTime = Math.pow(2, attempt - 1) * 1000;
        console.log(`[⏳] Waiting ${waitTime}ms before retry...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }
    }
  }
  
  // All retries failed
  console.log(`[❌] ${operationName} failed after ${maxRetries} attempts`);
  throw lastError;
}

let student_answer;
let original_student_answer;

// Class for performing static analysis-based grading
export default class DynamicAnalysis {
  // Static analysis class
  static feedbackList = [];

  // Constructor
  constructor(_config) {
    this.config = _config;
    this.feedbackList = [];
  }

  // Method to grade student answers with retry logic
  async grade(_remaining, _student_answer) {
    console.log("---------------------------------------------");
    console.log("Grading: Dynamic Analysis");
    console.log("---");

    // Initialize variables
    let student_solution = [];
    let teacher_solution = [];
    let dbConnection = null;
    let immediateFailureOccurred = false; // Flag to track immediate failures

    // Prepare student and teacher answers
    original_student_answer = _student_answer;
    student_answer = prepareAnswerForGrading(_student_answer, this.config?.timestamp);
    const teacher_answer = prepareAnswerForGrading(this.config.correct_answer, this.config?.timestamp);

    // Prepare connection
    const dbType = this.config.engine;
    
    try {
      // Log current time
      console.log(new Date().toISOString());

      // Overall timeout for all database operations (5 minutes total)
      const overallTimeout = 5 * 60 * 1000; // 5 minutes
      const startTime = Date.now();
      
      const checkOverallTimeout = () => {
        if (Date.now() - startTime > overallTimeout) {
          throw new Error(`Database operations exceeded overall timeout of ${overallTimeout/1000}s`);
        }
      };

      // Database operations with retry logic
      await retryDatabaseOperation(async () => {
        checkOverallTimeout();
        // Prepare connection
        dbConnection = getDatabaseConnection(dbType, this.config.database, this.config.schema);
        
        // Connect to database
        await dbConnection.connect();
        console.log("[✅] Database connection established");
      }, "Database Connection", 5, 10000); // 10s timeout for connection
      
      checkOverallTimeout();
      
      // Execute student query with retry (20 minute timeout for complex queries)
      student_solution = await retryDatabaseOperation(async () => {
        checkOverallTimeout();
        console.log("[⚙️] Running: student_solution");
        console.log(student_answer);
        console.log("------");
        
        const result = await dbConnection.executeQuery("student_solution", student_answer, []);
        console.log(`[ℹ️] Student query returned ${result.length} rows`);
        return result;
      }, "Student Query Execution", 2, 1200000, student_answer); // 20 minute timeout + query for syntax check
      
      checkOverallTimeout();
      
      // Execute teacher query with retry (20 minute timeout for complex queries)
      teacher_solution = await retryDatabaseOperation(async () => {
        checkOverallTimeout();
        console.log("[⚙️] Running: teacher_solution");
        console.log(teacher_answer);
        console.log("------");
        
        const result = await dbConnection.executeQuery("teacher_solution", teacher_answer, []);
        console.log(`[ℹ️] Teacher query returned ${result.length} rows`);
        return result;
      }, "Teacher Query Execution", 2, 1200000, teacher_answer); // 20 minute timeout + query for syntax check

      // Smart sampling only for extremely large datasets (now that we have efficient algorithms)
      const SMART_SAMPLE_THRESHOLD = 50000;  // Much higher threshold since we're using efficient algorithms
      if (student_solution.length > SMART_SAMPLE_THRESHOLD || teacher_solution.length > SMART_SAMPLE_THRESHOLD) {
        console.log(`[ℹ️] Extremely large dataset detected - applying smart sampling`);
        const smartSampleSize = 10000;  // Much larger sample size since algorithms are efficient
        
        if (student_solution.length > SMART_SAMPLE_THRESHOLD) {
          student_solution = this.sampleArray(student_solution, smartSampleSize);
          console.log(`[ℹ️] Smart sampled student solution to ${student_solution.length} rows`);
        }
        
        if (teacher_solution.length > SMART_SAMPLE_THRESHOLD) {
          teacher_solution = this.sampleArray(teacher_solution, smartSampleSize);
          console.log(`[ℹ️] Smart sampled teacher solution to ${teacher_solution.length} rows`);
        }
      }

    } catch (err) {
      // Check if this is an immediate failure (syntax error or timeout)
      if (err.immediate_failure) {
        immediateFailureOccurred = true;
        console.log("[🚫] Immediate failure detected - returning zero points");
        
        // Store the response to return after cleanup
        const immediateResponse = {
          points: err.immediate_failure.points,
          feedback: err.immediate_failure.feedback
        };
        
        // Clean up and return
        await this.cleanupResources(dbConnection, immediateFailureOccurred);
        console.log("[✅] Immediate failure response ready");
        return immediateResponse;
      }
      
      console.log("------");
      console.log("[⚠️] Error occurred during database operations after all retries");
      console.log(student_answer);
      console.log("------");
      console.log(original_student_answer);
      console.log("------");
      console.error(`[❌] Final error message: Error with ${dbType} database:`, err);
      
      // Clean up and return appropriate error based on error type
      await this.cleanupResources(dbConnection, false);
      return this.handleDatabaseError(err);
    }

    // Clean up resources for successful case
    await this.cleanupResources(dbConnection, false);

    // Start grading process, initially at level 0 for the main query.
    let response = await this.executeGradingProcess(_remaining, teacher_solution, student_solution, this.config);
    
    // Clear large objects to help with garbage collection
    teacher_solution = null;
    student_solution = null;
    
    response.feedback = uniq(response.feedback);
    return response;
  }

  // Helper method to clean up resources with timeout protection
  async cleanupResources(dbConnection, isImmediateFailure) {
    try {
      // Clean up database connection with timeout
      if (dbConnection) {
        console.log("[🔌] Closing database connection...");
        
        // Add timeout for connection closing to prevent hanging
        const closeTimeout = isImmediateFailure ? 5000 : 10000; // Shorter timeout for immediate failures
        
        await Promise.race([
          dbConnection.close(),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error('Database close timeout')), closeTimeout)
          )
        ]);
        
        console.log("[🔌] Database connection closed successfully");
      }
    } catch (closeError) {
      console.error(`[⚠️] Error/timeout closing database connection: ${closeError.message}`);
      // Don't throw here - we want to return the response even if cleanup fails
      dbConnection = null; // Allow garbage collection
    }
    
    // Free memory
    original_student_answer = null;
    student_answer = null;
  }

  // Execute the grading process
  async executeGradingProcess(_remaining, teacher_solution, student_solution, config) {

    if (teacher_solution.length === 0) {
      this.feedbackList.push("[❌] Teacher solution didn't return data!");
      return { points: "0", feedback: this.feedbackList };
    }

    if(student_solution.length === 0) {
      this.feedbackList.push("[⚠️ ] Student solution returned no rows!");
      return { points: "0", feedback: this.feedbackList };
    }

    if (!teacher_solution || !student_solution) {
      return this.handleErrorInPackageData();
    }

    // Log memory usage
    const memUsage = process.memoryUsage();
    console.log(`[🧠] Memory usage before grading - RSS: ${Math.round(memUsage.rss / 1024 / 1024)}MB, Heap: ${Math.round(memUsage.heapUsed / 1024 / 1024)}/${Math.round(memUsage.heapTotal / 1024 / 1024)}MB`);

    // Construction Check
    _remaining = gradeConstructionSection(_remaining, teacher_solution, student_solution, config);
    
    // Data Check
    _remaining = gradeDataSection(_remaining, teacher_solution, student_solution, config);

    // Log memory usage after grading
    const memUsageAfter = process.memoryUsage();
    console.log(`[🧠] Memory usage after grading - RSS: ${Math.round(memUsageAfter.rss / 1024 / 1024)}MB, Heap: ${Math.round(memUsageAfter.heapUsed / 1024 / 1024)}/${Math.round(memUsageAfter.heapTotal / 1024 / 1024)}MB`);

    // Run garbage collection if available (only works with --expose-gc flag)
    if (global.gc) {
      console.log('[🧹] Running manual garbage collection');
      global.gc();
    }

    return { points: _remaining, feedback: DynamicAnalysis.feedbackList };
  }

  // Handle errors in the received package data
  handleErrorInPackageData() {
    this.feedbackList.push("[❌] I cannot parse queries in dynamic analysis!");
    return { points: "0", feedback: this.feedbackList };
  }

  // Sample an array down to a specific size
  sampleArray(array, sampleSize) {
    if (array.length <= sampleSize) return array;
    
    const result = [];
    const step = Math.floor(array.length / sampleSize);
    
    for (let i = 0; i < array.length && result.length < sampleSize; i += step) {
      result.push(array[i]);
    }
    
    return result;
  }

  // Handle database errors
  handleDatabaseError(error) {
    const errorMessage = error.message || error.toString();
    const errorCode = error.code;
    
    console.log(`[🔍] Analyzing database error - Code: ${errorCode}, Message: ${errorMessage}`);
    
    // Handle specific database errors
    if (errorCode === '57014' || errorMessage.includes('canceling statement due to statement timeout')) {
      this.feedbackList.push("[❌] Query execution timed out. The query is too slow or inefficient.");
      return { points: "0", feedback: this.feedbackList };
    }
    
    if (errorCode === 'ECONNREFUSED' || errorCode === '57P01' || errorCode === '08006') {
      this.feedbackList.push("[❌] Database connection error. Please try again later.");
      return { points: "0", feedback: this.feedbackList };
    }
    
    if (errorMessage.includes('timed out after')) {
      this.feedbackList.push("[❌] Operation timed out. The query or connection took too long.");
      return { points: "0", feedback: this.feedbackList };
    }
    
    if (errorMessage.includes('exceeded overall timeout')) {
      this.feedbackList.push("[❌] Overall operation timeout exceeded. The grading process took too long.");
      return { points: "0", feedback: this.feedbackList };
    }
    
    // Generic database error
    console.log(`[⚠️] Unhandled database error type: ${errorCode} - ${errorMessage}`);
    this.feedbackList.push(`[❌] Database error occurred: ${errorMessage}`);
    return { points: "0", feedback: this.feedbackList };
  }
}
