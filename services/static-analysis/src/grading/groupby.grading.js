// Import necessary utility functions
import { arraysEqual } from "../utils/analysis.utils.js";
import { addFeedbackAndLog, deduct } from "../utils/grading.utils.js";

// Functions related to grading the GROUP BY section
// Grade the GROUP BY section of the SQL query
export function gradeGroupBySection(_remaining, teacher_solution, student_solution, config, which_query) {
  try {
    // Safety checks for required inputs
    if (!teacher_solution || !student_solution || !config) {
      console.warn("Missing required inputs for GROUP BY grading");
      return _remaining;
    }
    
    console.log("Grading GROUP BY section with structures:");
    console.log("Teacher GROUP BY:", teacher_solution.group ? 
      JSON.stringify(teacher_solution.group).substring(0, 100) + "..." : "undefined");
    console.log("Student GROUP BY:", student_solution.group ? 
      JSON.stringify(student_solution.group).substring(0, 100) + "..." : "undefined");
    
    // Initialize with default empty objects if not present
    let groupby_correct = teacher_solution.group || { conditions: [] };
    let groupby_student = student_solution.group || { conditions: [] };
    
    // Deduct points for incorrect GROUP BY columns
    const { isIncorrectGroupBy, remaining } = deductForIncorrectGroupByColumns(
      _remaining, 
      groupby_correct, 
      groupby_student, 
      config, 
      which_query,
      teacher_solution,
      student_solution
    );
    
    _remaining = remaining;
    
    // If GROUP BY columns are incorrect, check for partial correctness
    if (isIncorrectGroupBy) {
      _remaining = deductForPartialCorrectGroupByColumns(
        _remaining, 
        groupby_correct, 
        groupby_student, 
        config, 
        which_query
      );
    }
    
    // Log grading completion for the GROUP BY section
    console.log(`[✅] GROUP BY: Section finished grading`);
    
    return _remaining;
  } catch (error) {
    console.error(`Error in GROUP BY grading: ${error.message}`);
    console.error(error.stack);
    return _remaining;
  }
}

// Deduct points for incorrect GROUP BY columns
function deductForIncorrectGroupByColumns(_remaining, groupby_correct, groupby_student, config, which_query, teacher_solution, student_solution) {
  try {
    if (!config.groupby_not_correct?.status === "on") {
      return { isIncorrectGroupBy: false, remaining: _remaining };
    }
    
    // Ensure conditions exist before proceeding
    const correctConditions = groupby_correct?.conditions || [];
    const studentConditions = groupby_student?.conditions || [];
    
    // Skip comparison if either has no conditions
    if (correctConditions.length === 0 && studentConditions.length === 0) {
      return { isIncorrectGroupBy: false, remaining: _remaining };
    }
    
    // If teacher has no GROUP BY but student does, check if this is a valid alternative approach
    // (e.g., student uses GROUP BY + HAVING instead of WHERE + NOT IN)
    if (correctConditions.length === 0 && studentConditions.length > 0) {
      // Check if student also has HAVING - suggests alternative approach
      const studentHasHaving = student_solution?.having?.columns?.length > 0 || 
                               student_solution?.having?.clause_having?.length > 0;
      const teacherHasNoHaving = !teacher_solution?.having?.columns?.length && 
                                  !teacher_solution?.having?.clause_having?.length;
      
      if (studentHasHaving && teacherHasNoHaving) {
        // Student is using GROUP BY + HAVING as alternative to WHERE
        // This is a valid SQL pattern - don't penalize
        console.log("[INFO] Student uses GROUP BY + HAVING without teacher having these - may be valid alternative approach");
        return { isIncorrectGroupBy: false, remaining: _remaining };
      }
    }
    
    const groupby_correct_strings = constructGroupByStrings(correctConditions);
    const groupby_student_strings = constructGroupByStrings(studentConditions);
    
    if (!arraysEqual(groupby_correct_strings.sort(), groupby_student_strings.sort())) {
      _remaining = deduct(_remaining, config.clause_points_groupby, config.groupby_not_correct);
      addFeedbackAndLog(`${which_query.value} - GROUP BY: Incorrect columns`);
      return { isIncorrectGroupBy: true, remaining: _remaining }; // Indicate that GROUP BY columns are incorrect
    }
  } catch (error) {
    console.error(`Error in deductForIncorrectGroupByColumns: ${error.message}`);
  }
  
  return { isIncorrectGroupBy: false, remaining: _remaining };
}

// Deduct points for partially correct GROUP BY columns
function deductForPartialCorrectGroupByColumns(_remaining, groupby_correct, groupby_student, config, which_query) {
  try {
    if (!config.groupby_partial_correct_column?.status === "on") {
      return _remaining;
    }
    
    // Ensure conditions exist before proceeding
    const correctConditions = groupby_correct?.conditions || [];
    const studentConditions = groupby_student?.conditions || [];
    
    // Skip if either has no conditions
    if (correctConditions.length === 0 || studentConditions.length === 0) {
      return _remaining;
    }
    
    const simpleCorrect = simplifyGroupByConditions(correctConditions);
    const simpleStudent = simplifyGroupByConditions(studentConditions);
    
    simpleCorrect.forEach((c) => {
      if (simpleStudent.includes(c)) {
        _remaining = deduct(_remaining, config.clause_points_groupby, config.groupby_partial_correct_column);
        addFeedbackAndLog(`${which_query.value} - GROUP BY: Partial, column ${c} found`);
      }
    });
  } catch (error) {
    console.error(`Error in deductForPartialCorrectGroupByColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Helper function to construct strings from GROUP BY conditions for comparison
function constructGroupByStrings(conditions) {
  if (!conditions || !Array.isArray(conditions)) {
    return [];
  }
  
  return conditions.map((item) => {
    if (!item || typeof item !== 'object') {
      return '';
    }
    
    // Get the first key in the item object
    const key = Object.keys(item)[0];
    
    if (!key) {
      return '';
    }
    
    let returnValue = item[key];
    
    if (!returnValue) {
      return '';
    }
    
    if (typeof returnValue === 'string' && returnValue.includes(".")) {
      returnValue = returnValue.split(".")[1];
    }
    
    return returnValue;
  }).filter(value => value !== ''); // Filter out empty strings
}

// Helper function to simplify GROUP BY conditions for partial correctness checks
function simplifyGroupByConditions(conditions) {
  if (!conditions || !Array.isArray(conditions)) {
    return [];
  }
  
  return conditions.map((obc) => {
    if (!obc || typeof obc !== 'object') {
      return '';
    }
    
    const key = Object.keys(obc)[0];
    
    if (!key || !obc[key]) {
      return '';
    }
    
    return key + "(" + obc[key] + ")";
  }).filter(value => value !== ''); // Filter out empty strings
}