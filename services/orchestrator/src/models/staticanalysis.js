// Import necessary configurations and services
import serviceConfig from "../config/env.config.js";
import RabbitMq from "../services/rabbitmq.service.js";
import { normalize, deduct, arraysEqual, compareColumns, selectCountSubqueries, whereCountSubqueries } from "./utils.js";

let from_correct = null;
let from_student = null;

// Class for performing static analysis-based grading
export default class StaticAnalysis {
  constructor(_config) {
    this.config = _config;
    this.feedbackList = [];
  }

  // Method to grade student answers
  async grade(_remaining, _student_answer) {
    console.log("---------------------------------------------");
    console.log("Grading: Static Analysis");
    console.log("---");

    // Setup RabbitMQ connection
    const { amqp, parser_queue } = serviceConfig.rabbitMq;
    let rabbitMq = new RabbitMq(amqp);
    let _prepare_package = this.preparePackage(_student_answer);

    // Send data to RabbitMQ and wait for acknowledgment
    await rabbitMq.connect();
    await rabbitMq.sendToQueue(parser_queue, JSON.stringify(_prepare_package));
    let packagedData = JSON.parse(await rabbitMq.ack(parser_queue));
    await rabbitMq.closeConnection();

    // Handle error in packaged data
    if (packagedData.status == 500) {
      return this.handleErrorInPackageData(packagedData);
    }

    // Extract solutions from the packaged data
    let { teacher_solution, student_solution } = this.extractSolutions(packagedData);

    // Grade each section of the SQL query
    _remaining = this.gradeFromSection(_remaining, teacher_solution, student_solution);
    _remaining = this.gradeWhereSection(_remaining, teacher_solution, student_solution);
    _remaining = this.gradeGroupBySection(_remaining, teacher_solution, student_solution);
    _remaining = this.gradeSelectSection(_remaining, teacher_solution, student_solution);
    _remaining = this.gradeOrderBySection(_remaining, teacher_solution, student_solution);

    console.log("---------------------------------------------");

    return { points: _remaining, feedback: this.feedbackList };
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
    if (packagedData.value.solution == "student_solution") {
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

  // Grade the FROM section of the SQL query
  gradeFromSection(_remaining, teacher_solution, student_solution) {
    // Extract the 'from' clauses from teacher's and student's solutions
    from_correct = teacher_solution.from;
    from_student = student_solution.from;

    // Deduct points for missing tables
    _remaining = this.deductForMissingTables(_remaining, from_correct, from_student);

    // Deduct points for incorrect joins
    _remaining = this.deductForIncorrectJoins(_remaining, from_correct, from_student);

    // Deduct points if more joins than allowed are used
    _remaining = this.deductForExcessJoins(_remaining, from_correct, from_student);

    // Deduct points for incorrect join types if required
    _remaining = this.deductForIncorrectJoinTypes(_remaining, from_correct, from_student);

    // Print
    console.log(`[✅] FROM: Section finished grading`);

    return _remaining;
  }

  // Deduct points for missing tables in the FROM section
  deductForMissingTables(_remaining, from_correct, from_student) {
    if (this.config.from_each_missing_table && this.config.from_each_missing_table.status === "on") {
      for (let alias in from_correct.tables) {
        let table = from_correct.tables[alias];
        if (typeof table === "string" && !Object.values(from_student.tables).includes(table)) {
          _remaining = deduct(_remaining, this.config.clause_points_from, this.config.from_each_missing_table);
          console.log(`[-] FROM: Missing table ${table}`);
          this.feedbackList.push(`FROM: Missing table ${table}`);
        }
      }
    }
    return _remaining;
  }

  // Deduct points for incorrect joins in the FROM section
  deductForIncorrectJoins(_remaining, from_correct, from_student) {
    if (this.config.from_each_wrong_join && this.config.from_each_wrong_join.status === "on") {
      for (let join of from_correct.predicates) {
        let found = false;
        for (let so of from_student.predicates) {
          if (this.isJoinCorrect(join, so)) {
            if (so.join_type !== join.join_type) {
              _remaining = this.deductPoints(_remaining, "FROM", "Incorrect join of tables");
            }
            found = true;
            break;
          }
        }
        if (!found) {
          _remaining = this.deductPoints(_remaining, "FROM", `Missing join of tables ${join.table_from} and ${join.table_to}`);
        }
      }
    }
    return _remaining;
  }

  // Helper function to check if a join is correct
  isJoinCorrect(join, studentJoin) {
    return (
      studentJoin.table_from === join.table_from &&
      studentJoin.table_to === join.table_to &&
      studentJoin.column_from === join.column_from &&
      studentJoin.column_to === join.column_to
    );
  }

  // Helper function to deduct points and log feedback
  deductPoints(_remaining, section, message) {
    _remaining = deduct(_remaining, this.config.clause_points_from, this.config.from_each_wrong_join);
    console.log(`[-] ${section}: ${message}`);
    this.feedbackList.push(`${section}: ${message}`);
    return _remaining;
  }

  // Deduct points for using more joins than allowed in the FROM section
  deductForExcessJoins(_remaining, from_correct, from_student) {
    if (this.config.from_max_joins_allowed && this.config.from_max_joins_allowed.status === "on") {
      let num_of_joins_in_from = this.countJoinsInFrom(from_student);
      if (num_of_joins_in_from > this.config.from_max_joins_allowed.num) {
        _remaining = deduct(_remaining, this.config.clause_points_from, this.config.from_max_joins_allowed);
        console.log(`[-] FROM: More than the allowed ${this.config.from_max_joins_allowed.num} joins found`);
        this.feedbackList.push(`FROM: More than the allowed ${this.config.from_max_joins_allowed.num} joins found`);
      }
    }
    return _remaining;
  }

  // Helper function to count the number of joins in a FROM clause
  countJoinsInFrom(from_student) {
    let num_of_joins_in_from = 0;
    for (let value of from_student.clause_from) {
      if (typeof value === "object") {
        let joins_in_from = Object.entries(value)
          .filter(([key, val]) => key.toLowerCase().includes("join"))
          .map(([key, val]) => val);
        num_of_joins_in_from += joins_in_from.length;
      }
    }
    return num_of_joins_in_from;
  }

  // Deduct points for not using a specific join type if required in the FROM section
  deductForIncorrectJoinTypes(_remaining, from_correct, from_student) {
    if (this.config.from_use_specific_join && this.config.from_use_specific_join.status === "on") {
      let found = from_student.predicates.some(
        (join) => join.join_type_original.toLowerCase() === this.config.from_use_specific_join.specific_join.toLowerCase()
      );
      if (!found) {
        _remaining = deduct(_remaining, this.config.clause_points_from, this.config.from_use_specific_join);
        console.log(`[-] FROM: Missing specific join ${this.config.from_use_specific_join.specific_join}`);
        this.feedbackList.push(`FROM: Missing specific join ${this.config.from_use_specific_join.specific_join}`);
      }
    }
    return _remaining;
  }

  // Grade the WHERE section of the SQL query
  gradeWhereSection(_remaining, teacher_solution, student_solution) {
    let where_correct = teacher_solution.where;
    let where_student = student_solution.where;

    // Normalize the columns for comparison
    let where_correct_columns = normalize(from_correct.tables, where_correct.columns);
    let where_student_columns = normalize(from_student.tables, where_student.columns);

    // Deduct points for missing or incorrect columns
    _remaining = this.deductForMissingOrIncorrectColumns(_remaining, where_correct_columns, where_student_columns, where_correct, where_student);

    // Deduct points for missing specific operator if required
    _remaining = this.deductForMissingSpecificOperator(_remaining, where_student);

    // Deduct points for missing subqueries if required
    _remaining = this.deductForMissingSubqueries(_remaining, where_student);

    // Print
    console.log(`[✅] WHERE: Section finished grading`);

    return _remaining;
  }

  // Check for differences in WHERE columns
  checkColumnDifferences(where_correct, where_student) {
    let partial_check = where_student.columns.some((element) => !where_correct.columns.includes(element));
    return partial_check || where_student.clause_where.length !== where_correct.clause_where.length;
  }

  // Deduct points for missing or incorrect columns in WHERE section
  deductForMissingOrIncorrectColumns(_remaining, where_correct_columns, where_student_columns, where_correct, where_student) {
    let partial_check = this.checkColumnDifferences(where_correct, where_student);

    if (partial_check && this.config.where_partial_correct_column?.status === "on") {
      where_correct_columns.forEach((c_c) => {
        if (!where_student_columns.includes(c_c)) {
          _remaining = deduct(_remaining, this.config.clause_points_where, this.config.where_wrong_rows);
          this.addFeedbackAndLog(`WHERE: Missing columns: "${c_c}"`);
          // - PROVJERA - : MOZDA TREBA DODATI DUBINSKU ANALIZU
        } else {
          _remaining = deduct(_remaining, this.config.clause_points_where, this.config.where_partial_correct_column);
        }
      });

      if (partial_check) {
        where_student_columns.forEach((c_s) => {
          if (!where_correct_columns.includes(c_s)) {
            this.addFeedbackAndLog(`WHERE: Wrong columns: "${c_s}"`);
          }
        });
      }
    }

    return _remaining;
  }

  // Helper function to add feedback and log message
  addFeedbackAndLog(message) {
    console.log(`[-] ${message}`);
    this.feedbackList.push(message);
  }

  // Deduct points for missing specific operator in WHERE section
  deductForMissingSpecificOperator(_remaining, where_student) {
    if (
      this.config.where_use_specific_operator?.status === "on" &&
      (!where_student.operators || !where_student.operators.includes(this.config.where_use_specific_operator.specific_operator))
    ) {
      _remaining = deduct(_remaining, this.config.clause_points_where, this.config.where_use_specific_operator);
      this.addFeedbackAndLog(`WHERE: Missing specific operator ${this.config.where_use_specific_operator.specific_operator}`);
    }
    return _remaining;
  }

  // Deduct points for missing subqueries in WHERE section
  deductForMissingSubqueries(_remaining, where_student) {
    if (this.config.where_missing_subquery?.status === "on") {
      let number_of_subqueries = this.countSubqueriesInWhere(where_student);
      if (number_of_subqueries < this.config.where_missing_subquery.num) {
        _remaining = deduct(_remaining, this.config.clause_points_where, this.config.where_missing_subquery);
        this.addFeedbackAndLog(`WHERE: Not enough subqueries used, minimum ${this.config.where_missing_subquery.num} needed`);
      }
    }
    return _remaining;
  }

  // Helper function to count the number of subqueries in WHERE clause
  countSubqueriesInWhere(where_student) {
    let number_of_subqueries = 0;
    if (where_student.parsed) {
      where_student.clause_where.forEach((where_clause) => {
        number_of_subqueries += whereCountSubqueries(where_clause);
      });
    }
    return number_of_subqueries;
  }

  // Grade the GROUP BY section of the SQL query
  gradeGroupBySection(_remaining, teacher_solution, student_solution) {
    let groupby_correct = teacher_solution.group;
    let groupby_student = student_solution.group;

    // Deduct points for incorrect GROUP BY columns and check for partial correctness
    const { isIncorrectGroupBy, remaining } = this.deductForIncorrectGroupByColumns(_remaining, groupby_correct, groupby_student);

    _remaining = remaining;

    // If GROUP BY columns are incorrect, check for partial correctness
    if (isIncorrectGroupBy) {
      _remaining = this.deductForPartialCorrectGroupByColumns(_remaining, groupby_correct, groupby_student);
    }

    // Print
    console.log(`[✅] GROUP BY: Section finished grading`);

    return _remaining;
  }

  // Deduct points for incorrect GROUP BY columns
  deductForIncorrectGroupByColumns(_remaining, groupby_correct, groupby_student) {
    if (this.config.groupby_not_correct?.status === "on") {
      const groupby_correct_strings = this.constructGroupByStrings(groupby_correct.conditions);
      const groupby_student_strings = this.constructGroupByStrings(groupby_student.conditions);

      if (!arraysEqual(groupby_correct_strings.sort(), groupby_student_strings.sort())) {
        _remaining = deduct(_remaining, this.config.clause_points_groupby, this.config.groupby_not_correct);

        this.addFeedbackAndLog("GROUP BY: Incorrect columns");
        return { isIncorrectGroupBy: true, remaining: _remaining }; // Indicate that GROUP BY columns are incorrect
      }
    }
    return { isIncorrectGroupBy: false, remaining: _remaining }; // Indicate that GROUP BY columns are correct
  }

  // Helper function to construct strings from GROUP BY conditions for comparison
  constructGroupByStrings(conditions) {
    return conditions.map((item) => {
      const key = Object.keys(item)[0];
      const value = item[key];
      return key + "_" + value;
    });
  }

  // Deduct points for partially correct GROUP BY columns
  deductForPartialCorrectGroupByColumns(_remaining, groupby_correct, groupby_student) {
    if (this.config.groupby_partial_correct_column?.status === "on") {
      const simpleCorrect = this.simplifyGroupByConditions(groupby_correct.conditions);
      const simpleStudent = this.simplifyGroupByConditions(groupby_student.conditions);

      simpleCorrect.forEach((c) => {
        if (simpleStudent.includes(c)) {
          _remaining = deduct(_remaining, this.config.clause_points_groupby, this.config.groupby_partial_correct_column);
          this.addFeedbackAndLog(`GROUP BY: Partial, column ${c} found`);
        }
      });
    }
    return _remaining;
  }

  // Helper function to simplify GROUP BY conditions for partial correctness checks
  simplifyGroupByConditions(conditions) {
    return conditions.map((obc) => {
      const key = Object.keys(obc)[0];
      return key + "(" + obc[key] + ")";
    });
  }

  // Grade the SELECT section of the SQL query
  gradeSelectSection(_remaining, teacher_solution, student_solution) {
    let select_correct = teacher_solution.select;
    let select_student = student_solution.select;

    // Deduct points for each missing regular column
    _remaining = this.deductForMissingRegularColumns(_remaining, select_correct, select_student);

    // Deduct points for each missing column with a function
    _remaining = this.deductForMissingFunctionColumns(_remaining, select_correct, select_student);

    // Deduct points for each missing aggregate column
    _remaining = this.deductForMissingAggregateColumns(_remaining, select_correct, select_student);

    // Deduct points for insufficient subqueries if required
    if (this.config.select_subqueries_required?.status === "on") {
      _remaining = this.deductForInsufficientSubqueries(_remaining, select_student);
    }

    // Print
    console.log(`[✅] SELECT: Section finished grading`);

    return _remaining;
  }

  // Deduct points for missing regular columns in SELECT section
  deductForMissingRegularColumns(_remaining, select_correct, select_student) {
    if (this.config.select_missing_regular_column?.status === "on") {
      for (const column_name in select_correct.columns) {
        const column_content = select_correct.columns[column_name];
        if (typeof column_content === "string" && !compareColumns(column_name, select_student.columns)) {
          _remaining = deduct(_remaining, this.config.clause_points_select, this.config.select_missing_regular_column);
          this.addFeedbackAndLog(`SELECT: Missing column ${column_name}`);
        }
      }
    }
    return _remaining;
  }

  // Deduct points for missing function columns in SELECT section
  deductForMissingFunctionColumns(_remaining, select_correct, select_student) {
    if (this.config.select_missing_function_column?.status === "on") {
      for (const column_name in select_correct.columns) {
        const column_content = select_correct.columns[column_name];
        if (typeof column_content === "object") {
          if (!select_student.columns || !select_student.columns[column_name]) {
            _remaining = deduct(_remaining, this.config.clause_points_select, this.config.select_missing_function_column);

            let key = Object.keys(reverse_array[column_name])[0];
            this.addFeedbackAndLog(`SELECT: Missing function column ${select_correct.columns[column_name][key]}`);
          }
        }
      }
    }
    return _remaining;
  }

  // Deduct points for missing aggregate columns in SELECT section
  deductForMissingAggregateColumns(_remaining, select_correct, select_student) {
    if (this.config.select_missing_aggregate_column?.status === "on") {
      for (const column_name in select_correct.columns) {
        const column_content = select_correct.columns[column_name];
        if (typeof column_content === "object") {
          const functionName = Object.keys(column_content)[0];
          if (select_correct.aggregate_functions.includes(functionName)) {
            if (!(column_name in select_student.columns)) {
              _remaining = deduct(_remaining, this.config.clause_points_select, this.config.select_missing_aggregate_column);
              this.addFeedbackAndLog(`SELECT: Missing aggregate column ${Object.keys(select_correct.columns[column_name])[0]}`);
            }
          }
        }
      }
    }
    return _remaining;
  }

  // Deduct points for insufficient subqueries in SELECT section
  deductForInsufficientSubqueries(_remaining, select_student) {
    let numberOfSubqueries = 0;
    if (select_student.parsed) {
      for (const column of select_student.clause_select) {
        numberOfSubqueries += selectCountSubqueries(column);
      }
    }
    if (numberOfSubqueries > this.config.select_subqueries_required.num) {
      _remaining = deduct(_remaining, this.config.clause_points_where, this.config.select_subqueries_required);
      this.addFeedbackAndLog(`SELECT: Too much subqueries used, minimum ${this.config.select_subqueries_required.num} needed`);
    }
    return _remaining;
  }

  // Helper function to add feedback and log message
  addFeedbackAndLog(message) {
    console.log(`[-] ${message}`);
    this.feedbackList.push(message);
  }

  // Grade the ORDER BY section of the SQL query
  // Grade the ORDER BY section of the SQL query
  gradeOrderBySection(_remaining, teacher_solution, student_solution) {
    let orderby_correct = teacher_solution.order;
    let orderby_student = student_solution.order;

    // Deduct points for each missing column in ORDER BY
    _remaining = this.deductForMissingOrderByColumns(_remaining, orderby_correct, orderby_student);

    // Deduct points for each column with incorrect sorting order (ASC/DESC)
    _remaining = this.deductForWrongSortOrder(_remaining, orderby_correct, orderby_student);

    // Deduct points for incorrect column order in ORDER BY
    _remaining = this.deductForWrongColumnOrder(_remaining, orderby_correct, orderby_student);

    // Print
    console.log(`[✅] ORDERY BY: Section finished grading`);

    return _remaining;
  }

  // Deduct points for missing columns in ORDER BY section
  deductForMissingOrderByColumns(_remaining, orderby_correct, orderby_student) {
    if (this.config.orderby_each_missing_column?.status === "on") {
      for (const column of orderby_correct.columns) {
        if (!orderby_student.columns.includes(column)) {
          _remaining = deduct(_remaining, this.config.clause_points_orderby, this.config.orderby_each_missing_column);
          this.addFeedbackAndLog(`ORDER BY: Missing column ${column}`);
        }
      }
    }
    return _remaining;
  }

  // Deduct points for incorrect sorting order in ORDER BY section
  deductForWrongSortOrder(_remaining, orderby_correct, orderby_student) {
    if (this.config.orderby_each_wrong_ascdesc?.status === "on") {
      for (const correct_order of orderby_correct.clause_orderby) {
        const student_order = orderby_student.clause_orderby.find((order) => order.value === correct_order.value);

        if (student_order && student_order.sort !== correct_order.sort) {
          _remaining = deduct(_remaining, this.config.clause_points_orderby, this.config.orderby_each_wrong_ascdesc);
          this.addFeedbackAndLog(`ORDER BY: Column ${student_order.value} should be sorted ${correct_order.sort}`);
        }
      }
    }
    return _remaining;
  }

  // Deduct points for incorrect column order in ORDER BY section
  deductForWrongColumnOrder(_remaining, orderby_correct, orderby_student) {
    if (this.config.orderby_each_wrong_column_order?.status === "on") {
      for (let i = 0; i < orderby_correct.columns.length; i++) {
        const correct_column = orderby_correct.columns[i];
        const student_column = orderby_student.columns[i];

        if (!student_column || student_column !== correct_column) {
          _remaining = deduct(_remaining, this.config.clause_points_orderby, this.config.orderby_each_wrong_column_order);
          this.addFeedbackAndLog(`ORDER BY: Column ${i + 1} should be ${correct_column} but is ${student_column || "missing"}`);
        }
      }
    }
    return _remaining;
  }

  // Helper function to add feedback and log message
  addFeedbackAndLog(message) {
    console.log(`[-] ${message}`);
    this.feedbackList.push(message);
  }
}
