// Import
import { deduct, addFeedbackAndLog } from "../utils/grading.utils.js";

// Functions related to grading the CONSTRUCTION section

// Grade the CONSTRUCTION section of the SQL query
export function gradeConstructionSection(_remaining, teacher_solution, student_solution, config) {
  // Log grading start for the CONSTRUCTION section
  _remaining = deductForMissingColumns(_remaining, teacher_solution, student_solution, config);
  //_remaining = checkForDifferentSyntax(_remaining, teacher_solution, student_solution, config);

  // Log grading completion for the CONSTRUCTION section
  _remaining = deductForWrongOrderColumns(_remaining, teacher_solution, student_solution, config);

  // Log grading completion for the CONSTRUCTION section
  console.log(`[✅] CONSTRUCTION: Section finished grading`);

  return _remaining;
}

function returnMissingColumnsWithArrays(wrongArray, correctArray) {
  const missingColumns = new Set();

  // Create a map for quick lookup of correct values by any key that exists in both arrays
  const correctMap = correctArray.reduce((map, item) => {
    Object.keys(item).forEach((key) => {
      if (!map[key]) {
        map[key] = {};
      }
      map[key][item[key]] = item;
    });
    return map;
  }, {});

  // Create a map for quick lookup of wrong values by any key that exists in both arrays
  const wrongMap = wrongArray.reduce((map, item) => {
    Object.keys(item).forEach((key) => {
      if (!map[key]) {
        map[key] = {};
      }
      map[key][item[key]] = item;
    });
    return map;
  }, {});

  // Iterate over correctArray to find columns with arrays that are not arrays in wrongArray
  correctArray.forEach((correctItem) => {
    Object.keys(correctItem).forEach((key) => {
      const wrongItemsByKey = wrongMap[key];
      if (wrongItemsByKey) {
        const wrongItem = wrongItemsByKey[correctItem[key]];
        if (wrongItem) {
          Object.keys(correctItem).forEach((correctKey) => {
            if (Array.isArray(correctItem[correctKey]) && !Array.isArray(wrongItem[correctKey])) {
              missingColumns.add(correctKey);
            }
          });
        }
      }
    });
  });

  return Array.from(missingColumns);
}

function returnExtraColumnsNameWithArrays(wrongArray, correctArray) {
  const extraColumns = new Set();

  // Create a map for quick lookup of correct values by any key that exists in both arrays
  const correctMap = correctArray.reduce((map, item) => {
    Object.keys(item).forEach((key) => {
      if (!map[key]) {
        map[key] = {};
      }
      map[key][item[key]] = item;
    });
    return map;
  }, {});

  // Iterate over wrongArray to find columns with arrays that are not arrays in correctArray
  wrongArray.forEach((wrongItem) => {
    Object.keys(wrongItem).forEach((key) => {
      const correctItemsByKey = correctMap[key];
      if (correctItemsByKey) {
        const correctItem = correctItemsByKey[wrongItem[key]];
        if (correctItem) {
          Object.keys(wrongItem).forEach((wrongKey) => {
            if (Array.isArray(wrongItem[wrongKey]) && !Array.isArray(correctItem[wrongKey])) {
              extraColumns.add(wrongKey);
            }
          });
        }
      }
    });
  });

  return Array.from(extraColumns);
}

// Deduct points for missing columns
function deductForMissingColumns(_remaining, teacher_solution, student_solution, config) {
  if (config.wrong_columns && config.wrong_columns.status === "on") {

    // Prepare column names
    let teacherSolutionGetKeys = Object.keys(teacher_solution[0]);
    let studentSolutionGetKeys = Object.keys(student_solution[0]);


    // ToLowerKeys each column name
    teacherSolutionGetKeys = teacherSolutionGetKeys.map((col) => col.toLowerCase());
    studentSolutionGetKeys = studentSolutionGetKeys.map((col) => col.toLowerCase());

    // Check if teacher and student contain the same columns
    let missingColumns = teacherSolutionGetKeys.filter((col) => !studentSolutionGetKeys.includes(col));
    let missingColumnsWithArrays = returnMissingColumnsWithArrays(student_solution, teacher_solution);

    if (missingColumns.length > 0) {
      // Deduct points for missing columns
      _remaining = deduct(_remaining, config.clause_points_select, config.wrong_columns, config.max_points);
      addFeedbackAndLog(`SELECT: Columns are missing: ${missingColumns.join(", ")}`);

      if (config.partial_correct_columns && config.partial_correct_columns.status === "on") {
        // Add points with deduct for correct columns
        for (let i = 0; i < teacherSolutionGetKeys.length; i++) {
          if (studentSolutionGetKeys.includes(teacherSolutionGetKeys[i])) {
            _remaining = deduct(_remaining, config.clause_points_select, config.partial_correct_columns, config.max_points);
            addFeedbackAndLog(`SELECT: Column is correct: ${teacherSolutionGetKeys[i]}`);
          }
        }
      }
    }

    if (missingColumnsWithArrays.length > 0) {
      // Deduct points for missing columns with arrays
      _remaining = deduct(_remaining, config.clause_points_select, config.wrong_columns, config.max_points);
      addFeedbackAndLog(`SELECT: Columns are missing: ${missingColumnsWithArrays.join(", ")}`);
      if (config.partial_correct_columns && config.partial_correct_columns.status === "on") {
        // Add points with deduct for correct columns
        for (let i = 0; i < teacherSolutionGetKeys.length; i++) {
          if (studentSolutionGetKeys.includes(teacherSolutionGetKeys[i])) {
            _remaining = deduct(_remaining, config.clause_points_select, config.partial_correct_columns, config.max_points);
            addFeedbackAndLog(`SELECT: Column is correct: ${teacherSolutionGetKeys[i]}`);
          }
        }
      }
    }

    // Check if student has extra columns
    let extraColumns = studentSolutionGetKeys.filter((col) => !teacherSolutionGetKeys.includes(col));
    let extraColumnsWithArrays = returnExtraColumnsNameWithArrays(student_solution, teacher_solution);
    
    if (extraColumns.length > 0) {
      // Deduct points for extra columns
      _remaining = deduct(_remaining, config.clause_points_select, config.wrong_columns, config.max_points);
      addFeedbackAndLog(`SELECT: Student has extra columns: ${extraColumns.join(", ")}`);

      if (config.partial_correct_columns && config.partial_correct_columns.status === "on") {
        // Add points with deduct for correct columns
        for (let i = 0; i < studentSolutionGetKeys.length; i++) {
          if (teacherSolutionGetKeys.includes(studentSolutionGetKeys[i])) {
            _remaining = deduct(_remaining, config.clause_points_select, config.partial_correct_columns, config.max_points);
            addFeedbackAndLog(`SELECT: Column is correct: ${studentSolutionGetKeys[i]}`);
          }
        }
      }
    }

    if (extraColumnsWithArrays.length > 0) {
      // Deduct points for extra columns with arrays
      _remaining = deduct(_remaining, config.clause_points_select, config.wrong_columns, config.max_points);
      addFeedbackAndLog(`SELECT: Student has extra columns: ${extraColumnsWithArrays.join(", ")}`);

      if (config.partial_correct_columns && config.partial_correct_columns.status === "on") {
        // Add points with deduct for correct columns
        for (let i = 0; i < studentSolutionGetKeys.length; i++) {
          if (teacherSolutionGetKeys.includes(studentSolutionGetKeys[i])) {
            _remaining = deduct(_remaining, config.clause_points_select, config.partial_correct_columns, config.max_points);
            addFeedbackAndLog(`SELECT: Column is correct: ${studentSolutionGetKeys[i]}`);
          }
        }
      }
    }

  }
  return _remaining;
}

// Deduct points for wrong order of columns
function deductForWrongOrderColumns(_remaining, teacher_solution, student_solution, config) {
  if (config.wrong_order_columns && config.wrong_order_columns.status === "on") {
    // Prepare column names
    let teacherSolutionGetKeys = Object.keys(teacher_solution[0]);
    let studentSolutionGetKeys = Object.keys(student_solution[0]);

    // ToLowerKeys each column name
    teacherSolutionGetKeys = teacherSolutionGetKeys.map((col) => col.toLowerCase());
    studentSolutionGetKeys = studentSolutionGetKeys.map((col) => col.toLowerCase());

    // Check if teacher and student contain the same columns
    //let containsSameColumns = teacherSolutionGetKeys.every((col) => studentSolutionGetKeys.includes(col));

    // Check if the columns are in the wrong order
    let wrongOrderColumns = teacherSolutionGetKeys.filter((col, index) => col !== studentSolutionGetKeys[index]);
    //if (wrongOrderColumns.length > 0 && containsSameColumns) {
    if (wrongOrderColumns.length > 0) {
      // Deduct points for wrong order of columns
      _remaining = deduct(_remaining, config.clause_points_select, config.wrong_order_columns, config.max_points);
      addFeedbackAndLog(`SELECT: Columns are in wrong order. Student: ${studentSolutionGetKeys.join(", ")}. Professor: ${teacherSolutionGetKeys.join(", ")}`);
    }
  }
  return _remaining;
}