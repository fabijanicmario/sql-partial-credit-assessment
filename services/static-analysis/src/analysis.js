// Import necessary configurations, services, and utility functions
import serviceConfig from "./config/env.config.js";
import RabbitMq from "./services/rabbitmq.service.js";
import { gradeFromSection } from "./grading/from.grading.js";
import { gradeWhereSection } from "./grading/where.grading.js";
import { gradeHavingSection } from "./grading/having.grading.js";
import { gradeGroupBySection } from "./grading/groupby.grading.js";
import { gradeSelectSection } from "./grading/select.grading.js";
import { gradeOrderBySection } from "./grading/orderByGrading.js";
//import { detectSubqueries } from "./utils/analysis.utils.js";
import { uniq } from "./utils/grading.utils.js";
import SqlComparator from "./models/sqlcomparator.model.js";

function returnQueryStatus(_is_main_query, number) {
  if (_is_main_query) {
    return {
      value: "MAIN QUERY",
      status: true,
    };
  } else {
    return {
      value: "SUBQUERY " + number,
      status: false,
    };
  }
}

// Class for performing static analysis-based grading
export default class StaticAnalysis {
  // Static analysis class
  static feedbackList = [];

  // Constructor
  constructor(_config) {
    this.config = _config;
    this.feedbackList = [];
  }

  // Recursive function to grade subqueries.
async gradeSubqueries(teacherQuery, studentQuery, remaining, config, level) {
  let scoreSubquery = {
    points: remaining,
    feedback: [],
  };
  console.log("---------------------------------------------");
  console.log(`Grading: ${level === 0 ? "Mainquery" : "Subquery " + level}`);
  console.log("---------------------------------------------");
  
  // Guard against undefined or empty all_subqueries arrays
  const teacherSubqueries = teacherQuery.all_subqueries || [];
  const studentSubqueries = studentQuery?.all_subqueries || [];
  
  for (let i = 0; i < teacherSubqueries.length; i++) {
    let teacherSubquery = teacherSubqueries[i]?.value || {};
    // Check if student has a matching subquery
    let studentSubquery = i < studentSubqueries.length ? studentSubqueries[i]?.value || {} : {};
    
    // Grade each subquery.
    let subqueryScore = await this.executeGradingProcess(
      scoreSubquery.points, 
      teacherSubquery, 
      studentSubquery, 
      config, 
      returnQueryStatus(false, level)
    );
    
    scoreSubquery.points = subqueryScore.points;
    scoreSubquery.feedback = scoreSubquery.feedback.concat(subqueryScore.feedback);
    
    // If the current subquery has its own subqueries, recurse.
    // Add guards to check if subqueries exist and have length > 0
    if (teacherSubquery.all_subqueries && 
        teacherSubquery.all_subqueries.length > 0 && 
        studentSubquery.all_subqueries && 
        studentSubquery.all_subqueries.length > 0) {
      let nestedScore = await this.gradeSubqueries(
        teacherSubquery, 
        studentSubquery, 
        scoreSubquery.points, 
        config, 
        level + 1
      );
      
      scoreSubquery.points = nestedScore.points;
      scoreSubquery.feedback = scoreSubquery.feedback.concat(nestedScore.feedback);
    }
  }
  
  return scoreSubquery;
}


  // Grade the main query and its subqueries.
  async gradeMainAndSubqueries(teacher_solution, student_solution, config) {
    let remaining = 100;

    let score = {
      points: remaining,
      feedback: [],
    };

    console.log("---------------------------------------------");
    console.log(`Grading: 'Mainquery'`);
    console.log("---------------------------------------------");

    // Grade the main query first.
    let mainQueryScore = await this.executeGradingProcess(score.points, teacher_solution, student_solution, config, returnQueryStatus(true, 0));
    score.points = mainQueryScore.points;
    score.feedback = mainQueryScore.feedback;

    // Now, handle subqueries, if any, through a separate recursive function.
    if (teacher_solution.all_subqueries && teacher_solution.all_subqueries.length > 0) { // Dodatno provijeri poslije
      let subqueryScore = await this.gradeSubqueries(teacher_solution, student_solution, score.points, config, 1); // Start recursion with level 1 for subqueries.
      score.points = subqueryScore.points;
      score.feedback = score.feedback.concat(subqueryScore.feedback);
    }

    return score;
  }

  // Method to grade student answers
  async grade(_remaining, _student_answer) {
    console.log("---------------------------------------------");
    console.log("Grading: Static Analysis");
    console.log("---");

    // Setup RabbitMQ connection
    const { amqp, parser_queue } = serviceConfig.rabbitMq;
    let rabbitMq = new RabbitMq(amqp); // temporary connection (isPersistent = false)
    let _prepare_package = this.preparePackage(_student_answer);

    try {
      // Send data to RabbitMQ and wait for acknowledgment
      await rabbitMq.connect();
      await rabbitMq.sendToQueue(parser_queue, JSON.stringify(_prepare_package));
      let packagedData = JSON.parse(await rabbitMq.ack(parser_queue));
      await rabbitMq.closeChannel();
      await rabbitMq.closeConnection();

      // Handle error in packaged data
      if (packagedData.status == 500) {
        const sqlComparator = new SqlComparator();
        let responseCompatrator = sqlComparator.compareSql(_prepare_package[1].query, _prepare_package[0].query, packagedData.value.errors_from_parser);
        if (responseCompatrator) {
          return { points: 0, feedback: responseCompatrator };
        } else {
          return this.handleErrorInPackageData(packagedData);
        }
      }

      // Extract solutions from the packaged data
      let { teacher_solution, student_solution } = this.extractSolutions(packagedData);

      // Start grading process, initially at level 0 for the main query.
      let response = await this.gradeMainAndSubqueries(teacher_solution, student_solution, this.config);
      response.feedback = uniq(response.feedback);
      return response;
    } catch (error) {
      console.error("[❌] Error in static analysis:", error);
      await rabbitMq.closeChannel();
      await rabbitMq.closeConnection();
      return { points: 0, feedback: ["[❌] An error occurred while grading this student answer"] };
    }
  }

  // Execute the grading process
  async executeGradingProcess(_remaining, teacher_solution, student_solution, config, _subquery_status) {
    
    // Grade each section of the SQL query
    let { from_section, remaining } = gradeFromSection(_remaining, teacher_solution, student_solution, config, _subquery_status);
    _remaining = remaining;

    // WHERE section
    _remaining = gradeWhereSection(_remaining, teacher_solution, student_solution, config, from_section, _subquery_status);

    // HAVING section
    _remaining = gradeHavingSection(_remaining, teacher_solution, student_solution, config, from_section, _subquery_status);

    // GROUP BY section
    _remaining = gradeGroupBySection(_remaining, teacher_solution, student_solution, config, _subquery_status);

    // SELECT section
    _remaining = gradeSelectSection(_remaining, teacher_solution, student_solution, config, _subquery_status);

    // ORDER BY section
    _remaining = gradeOrderBySection(_remaining, teacher_solution, student_solution, config, _subquery_status);

    return { points: _remaining, feedback: StaticAnalysis.feedbackList };
  }

  // Prepare package with student and teacher solutions
  preparePackage(_student_answer) {
    return [
      {
        name: "student_solution",
        query: _student_answer,
      },
      {
        name: "teacher_solution",
        query: this.config.correct_answer,
      },
    ];
  }

  // Handle errors in the received package data
  handleErrorInPackageData(packagedData) {
    if (packagedData.value.solution === "student_solution") {
      this.feedbackList.push(packagedData.value.message);
      return { points: 0, feedback: this.feedbackList };
    } else {
      new Error("[❌] Teacher Solution is not correct!", packagedData.value.message);
      this.feedbackList.push("[❌] Teacher Solution is not correct!");
      return { points: "NaN", feedback: this.feedbackList };
    }
  }

  // Extract solutions from the packaged data
  extractSolutions(packagedData) {
    let teacher_solution = packagedData.value.find((x) => x.solution === "teacher_solution").result;
    let student_solution = packagedData.value.find((x) => x.solution === "student_solution").result;
    return { teacher_solution, student_solution };
  }
}
