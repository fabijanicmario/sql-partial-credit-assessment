// Import necessary utility functions
import { normalize, checkColumnDifferences, checkValuesDifferences, countSubqueriesInHaving } from "../utils/analysis.utils.js";
import { addFeedbackAndLog, deduct } from "../utils/grading.utils.js";

// Functions related to grading the HAVING section
// Grade the HAVING section of the SQL query
export function gradeHavingSection(_remaining, teacher_solution, student_solution, config, from_section, which_query) {
  try {
    // Safety checks for required inputs
    if (!teacher_solution || !student_solution || !config || !from_section) {
      console.warn("Missing required inputs for HAVING grading");
      return _remaining;
    }

    console.log("Grading HAVING section with structures:");
    console.log("Teacher HAVING:", teacher_solution.having ? 
      JSON.stringify(teacher_solution.having).substring(0, 100) + "..." : "undefined");
    console.log("Student HAVING:", student_solution.having ? 
      JSON.stringify(student_solution.having).substring(0, 100) + "..." : "undefined");
    
    const teacherHasHaving = teacher_solution.having && 
      (teacher_solution.having.columns?.length > 0 || teacher_solution.having.clause_having?.length > 0);
    const studentHasHaving = student_solution.having && 
      (student_solution.having.columns?.length > 0 || student_solution.having.clause_having?.length > 0);
    
    if (teacherHasHaving && !studentHasHaving && config.having_missing_clause?.status === "on") {
      _remaining = deduct(_remaining, config.clause_points_having, config.having_missing_clause);
      addFeedbackAndLog(`${which_query.value} - HAVING: Missing HAVING clause`);
      console.log(`[❌] HAVING: Clause is completely missing`);
      return _remaining;
    }
    
    // Initialize having structures with defaults
    let having_correct = teacher_solution.having || { columns: [], clause_having: [] };
    let having_student = student_solution.having || { columns: [], clause_having: [] };
    
    // Ensure from_section structures have tables
    const from_correct_tables = from_section.from_correct?.tables || {};
    const from_student_tables = from_section.from_student?.tables || {};
    
    // Normalize the columns for comparison
    let having_correct_columns = normalize(from_correct_tables, having_correct.columns || []);
    let having_student_columns = normalize(from_student_tables, having_student.columns || []);

    // Deduct points for missing or incorrect columns
    _remaining = deductForMissingOrIncorrectColumns(
      _remaining, 
      having_correct_columns, 
      having_student_columns, 
      having_correct, 
      having_student, 
      config, 
      which_query
    );
    
    // Deduct points for missing specific operator if required
    _remaining = deductForMissingSpecificOperator(
      _remaining, 
      having_student, 
      config, 
      which_query
    );
    
    // Deduct points for same value if required
    _remaining = deductForWrongValue(
      _remaining, 
      having_correct, 
      having_student, 
      config, 
      which_query
    );
    
    // Deduct points for missing aggregate columns if required
    _remaining = deductForMissingAggregateColumns(
      _remaining, 
      having_correct, 
      having_student, 
      config, 
      which_query
    );
    
    // Deduct points for missing function columns if required
    _remaining = deductForMissingFunctionColumns(
      _remaining, 
      having_correct, 
      having_student, 
      config, 
      which_query
    );
    
    // Deduct points for missing subqueries if required
    _remaining = deductForMissingSubqueries(
      _remaining, 
      having_student, 
      config, 
      which_query
    );
    
    // Log grading completion for the HAVING section
    console.log(`[✅] HAVING: Section finished grading`);
    
    return _remaining;
  } catch (error) {
    console.error(`Error in HAVING grading: ${error.message}`);
    console.error(error.stack);
    return _remaining;
  }
}

function extractColumnsFromClauseHaving(data) {
  if (!data || !data.clause_having) {
    return [];
  }
  
  function extractColumns(clause) {
    let columns = [];
    
    if (!clause) {
      return columns;
    }
    
    if (Array.isArray(clause)) {
      clause.forEach((item) => {
        // Skip over 'in' clause containing a subquery
        if (typeof item === "object" && item && item.in && isSubquery(item.in[1])) {
          return; // Skip this iteration
        }
        // If it's an object and not a subquery, continue extraction
        if (typeof item === "object" && item && !isSubquery(item)) {
          columns.push(...extractColumns(item));
        }
        // If it's a string, it might be a column name
        else if (typeof item === "string") {
          columns.push(item);
        }
      });
    } else if (typeof clause === "object" && clause && !isSubquery(clause)) {
      Object.keys(clause).forEach((key) => {
        columns.push(...extractColumns(clause[key]));
      });
    }
    
    return columns;
  }
  
  function isSubquery(clause) {
    // Enhanced check for subquery structure - checks for typical SQL subquery structure
    if (typeof clause === "object" && clause !== null) {
      if ("select" in clause && "from" in clause) {
        return true;
      }
    }
    return false;
  }
  
  return extractColumns(data.clause_having);
}

// Deduct points for missing or incorrect columns in HAVING section
function deductForMissingOrIncorrectColumns(_remaining, having_correct_columns, having_student_columns, having_correct, having_student, config, which_query) {
  if (!config || !config.having_partial_correct_column || !having_correct || !having_student) {
    return _remaining;
  }
  
  try {
    let partial_check = checkColumnDifferences(having_correct, having_student);
    
    if (partial_check && config.having_partial_correct_column?.status === "on") {
      having_correct_columns = extractColumnsFromClauseHaving(having_correct) || [];
      having_student_columns = extractColumnsFromClauseHaving(having_student) || [];
      
      // Check for missing columns in student's HAVING (only if teacher has HAVING)
      having_correct_columns.forEach((c_c) => {
        if (!having_student_columns.includes(c_c)) {
          _remaining = deduct(_remaining, config.clause_points_having, config.having_wrong_rows);
          addFeedbackAndLog(`${which_query.value} - HAVING: Missing columns: "${c_c}"`);
        }
      });
      
      // Only flag "wrong columns" if teacher actually has HAVING with columns
      // If teacher has no HAVING, student might be using HAVING as an alternative to WHERE
      // (e.g., NOT IN condition moved to HAVING with GROUP BY) - this is a valid approach
      if (partial_check && having_correct_columns.length > 0) {
        having_student_columns.forEach((c_s) => {
          if (!having_correct_columns.includes(c_s)) {
            addFeedbackAndLog(`${which_query.value} - HAVING: Wrong columns: "${c_s}"`);
          }
        });
      } else if (having_correct_columns.length === 0 && having_student_columns.length > 0) {
        // Teacher has no HAVING, student does - this might be a valid alternative approach
        // (e.g., student uses GROUP BY + HAVING instead of WHERE for NOT IN)
        // Don't flag as error, just log info
        console.log(`[INFO] Student uses HAVING but teacher doesn't - may be valid alternative approach`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingOrIncorrectColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Check operator differences
function extractOperatorsFromClauseHaving(data) {
  if (!data || !data.clause_having) {
    return [];
  }
  
  // A helper function to recursively extract operators from the clause_having conditions
  function extractOperators(clause) {
    let operators = [];
    
    if (!clause) {
      return operators;
    }
    
    if (typeof clause === "object" && clause !== null) {
      if (Array.isArray(clause)) {
        // If it's an array, look for operators in each element
        clause.forEach((item) => {
          if (item) {
            operators.push(...extractOperators(item));
          }
        });
      } else {
        // For objects, keys are likely operators
        Object.keys(clause).forEach((key) => {
          // Assuming keys in the object are operators
          operators.push(key);
          
          // Recursively look for nested operators within arrays or objects
          if (clause[key] && typeof clause[key] === "object") {
            operators.push(...extractOperators(clause[key]));
          }
        });
      }
    }
    
    return operators;
  }
  
  // Extract operators from clause_having and remove duplicates
  return [...new Set(extractOperators(data.clause_having))]; // Using Set to remove duplicates
}

// Deduct points for missing specific operator in HAVING section
function deductForMissingSpecificOperator(_remaining, having_student, config, which_query) {
  if (!config || !config.having_use_specific_operator || !having_student) {
    return _remaining;
  }
  
  try {
    having_student.operators = extractOperatorsFromClauseHaving(having_student);
    
    if (
      config.having_use_specific_operator?.status === "on" &&
      (!having_student.operators || !having_student.operators.includes(config.having_use_specific_operator.specific_operator))
    ) {
      _remaining = deduct(_remaining, config.clause_points_having, config.having_use_specific_operator);
      addFeedbackAndLog(`${which_query.value} - HAVING: Missing specific operator ${config.having_use_specific_operator.specific_operator}`);
    }
  } catch (error) {
    console.error(`Error in deductForMissingSpecificOperator: ${error.message}`);
  }
  
  return _remaining;
}

// Extract values from clause_having
function extractValuesFromClauseHaving(data) {
  if (!data || !data.clause_having) {
    return [];
  }
  
  // A helper function to recursively extract values from the clause_having conditions
  function extractValues(clause) {
    let values = [];
    
    if (!clause) {
      return values;
    }
    
    if (Array.isArray(clause)) {
      // If it's an array, check if it's an operator condition array like ["s.ProizvodID", 1]
      if (clause.length === 2 && typeof clause[1] !== "object") {
        // Assuming the second element of the array is a value
        values.push(clause[1]);
      } else {
        // If it's not an operator condition array, search each item recursively
        clause.forEach((item) => {
          if (item) {
            values.push(...extractValues(item));
          }
        });
      }
    } else if (typeof clause === "object" && clause !== null) {
      // If it's an object, look for values in each value of each key
      Object.values(clause).forEach((value) => {
        if (value) {
          values.push(...extractValues(value));
        }
      });
    }
    
    return values;
  }
  
  // Extract values from clause_having
  return [...extractValues(data.clause_having)]; // Using Set to remove duplicates
}

function findAttributeNameByValue(data, wrongValue) {
  if (!data || !data.clause_having) {
    return null;
  }
  
  // A helper function to recursively search for the attribute name by value
  function searchAttributeName(clause, path = []) {
    if (!clause) {
      return null;
    }
    
    if (Array.isArray(clause)) {
      for (let i = 0; i < clause.length; i++) {
        let item = clause[i];
        
        if (typeof item === 'object' && item !== null) {
          // Iterate through each key-value pair in the object
          for (let [key, value] of Object.entries(item)) {
            let newPath = path.slice(); // Make a copy of the current path
            newPath.push(key); // Add the current key to the path
            
            if (Array.isArray(value)) {
              // If the value is an array, recursively call the function
              let result = searchAttributeName(value, newPath);
              if (result) return result;
            } else {
              // If the value matches the wrongValue, return the path
              if (value === wrongValue) {
                return newPath.join('.');
              }
            }
          }
        } else if (item === wrongValue && path.length > 0) {
          if (clause[0]) {
            let geyKey = Object.keys(clause[0])[0];
            if (geyKey && !isNaN(geyKey)) {
              return geyKey + "(" + clause[0][geyKey] + ")";
            } else {
              return clause[0];
            }
          }
        }
      }
    }
    
    return null;
  }
  
  return searchAttributeName(data.clause_having);
}

// Deduct points if not using same value in HAVING section
function deductForWrongValue(_remaining, having_correct, having_student, config, which_query) {
  if (!config || !config.having_same_value || !having_correct || !having_student) {
    return _remaining;
  }
  
  try {
    if (!having_student.values) {
      having_student.values = extractValuesFromClauseHaving(having_student);
    }
    
    if (!having_correct.values) {
      having_correct.values = extractValuesFromClauseHaving(having_correct);
    }
    
    let partial_check = checkValuesDifferences(having_correct, having_student);
    
    if (partial_check && config.having_same_value?.status === "on") {
      having_student.values.forEach((value) => {
        if (!having_correct.values.includes(value)) {
          let attributeName = findAttributeNameByValue(having_student, value);
          
          if (attributeName) {
            _remaining = deduct(_remaining, config.clause_points_having, config.having_wrong_rows);
            addFeedbackAndLog(`${which_query.value} - HAVING: Wrong value: "${value}" for ${attributeName}`);
          }
        }
      });
    }
  } catch (error) {
    console.error(`Error in deductForWrongValue: ${error.message}`);
  }
  
  return _remaining;
}

function isSubquery(columnContent) {
  // Determine if the given column content represents a subquery
  if (!columnContent) {
    return false;
  }
  
  // Adjust this logic according to how subqueries are represented in your data
  return typeof columnContent === "object" && columnContent !== null && "select" in columnContent;
}

// Deduct points for missing function columns in SELECT section
function deductForMissingFunctionColumns(_remaining, having_correct, having_student, config, which_query) {
  if (!config || !config.select_missing_function_column || !having_correct || !having_student) {
    return _remaining;
  }
  
  try {
    if (config.select_missing_function_column?.status === "on") {
      // Create a map of required functions and columns from the correct solution
      let requiredFunctions = new Map();
      
      if (having_correct.columns_type) {
        for (const column_name in having_correct.columns_type) {
          const correctColumnContent = having_correct.columns_type[column_name];
          
          if (typeof correctColumnContent === "object" && correctColumnContent !== null && !isSubquery(correctColumnContent)) {
            const functionName = Object.keys(correctColumnContent)[0];
            
            if (functionName) {
              const functionValue = correctColumnContent[functionName];
              requiredFunctions.set(functionName, functionValue);
            }
          }
        }
      }
      
      // Check each required function-column pair in the student's submission
      for (let [requiredFunction, requiredColumn] of requiredFunctions) {
        let found = false;
        
        if (having_student.columns_type) {
          for (const studentColumn in having_student.columns_type) {
            const studentColumnContent = having_student.columns_type[studentColumn];
            
            if (
              typeof studentColumnContent === "object" &&
              studentColumnContent !== null &&
              !isSubquery(studentColumnContent)
            ) {
              const studentFunctionName = Object.keys(studentColumnContent)[0];
              
              if (studentFunctionName) {
                const studentFunctionValue = studentColumnContent[studentFunctionName];
                
                if (requiredFunction === studentFunctionName && requiredColumn === studentFunctionValue) {
                  found = true;
                  break;
                }
              }
            }
          }
        }
        
        if (!found && (!having_student.aggregate_functions || !having_student.aggregate_functions.includes(requiredFunction))) {
          _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
          addFeedbackAndLog(`${which_query.value} - HAVING: Missing or incorrect function column. Expected ${requiredFunction}(${requiredColumn})`);
        }
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingFunctionColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Deduct points for missing aggregate columns in HAVING section
function deductForMissingAggregateColumns(_remaining, having_correct, having_student, config, which_query) {
  if (!config || !config.having_missing_aggregate_column || !having_correct || !having_student) {
    return _remaining;
  }
  
  try {
    if (config.having_missing_aggregate_column?.status === "on") {
      // Create a map of required functions and columns from the correct solution
      let requiredFunctions = new Map();
      
      if (having_correct.columns_type) {
        for (const column_name in having_correct.columns_type) {
          const correctColumnContent = having_correct.columns_type[column_name];
          
          if (typeof correctColumnContent === "object" && correctColumnContent !== null && !isSubquery(correctColumnContent)) {
            const functionName = Object.keys(correctColumnContent)[0];
            
            if (functionName) {
              const functionValue = correctColumnContent[functionName];
              requiredFunctions.set(functionName, functionValue);
            }
          }
        }
      }
      
      // Check each required function-column pair in the student's submission
      for (let [requiredFunction, requiredColumn] of requiredFunctions) {
        let found = false;
        
        if (having_student.columns_type) {
          for (const studentColumn in having_student.columns_type) {
            const studentColumnContent = having_student.columns_type[studentColumn];
            
            if (
              typeof studentColumnContent === "object" &&
              studentColumnContent !== null &&
              !isSubquery(studentColumnContent) &&
              having_student.aggregate_functions &&
              having_student.aggregate_functions.includes(Object.keys(studentColumnContent)[0])
            ) {
              const studentFunctionName = Object.keys(studentColumnContent)[0];
              
              if (studentFunctionName) {
                const studentFunctionValue = studentColumnContent[studentFunctionName];
                
                if (requiredFunction === studentFunctionName && requiredColumn === studentFunctionValue) {
                  found = true;
                  break;
                }
              }
            }
          }
        }
        
        if (!found && having_student.aggregate_functions && having_student.aggregate_functions.includes(requiredFunction)) {
          _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
          addFeedbackAndLog(`${which_query.value} - HAVING: Missing or incorrect aggregate column. Expected ${requiredFunction}(${requiredColumn})`);
        }
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingAggregateColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Deduct points for missing subqueries in HAVING section
function deductForMissingSubqueries(_remaining, having_student, config, which_query) {
  if (!config || !config.having_missing_subquery || !having_student) {
    return _remaining;
  }
  
  try {
    if (config.having_missing_subquery?.status === "on") {
      let number_of_subqueries = countSubqueriesInHaving(having_student);
      
      if (number_of_subqueries < config.having_missing_subquery.num) {
        _remaining = deduct(_remaining, config.clause_points_having, config.having_missing_subquery);
        addFeedbackAndLog(`${which_query.value} - HAVING: Not enough subqueries used, minimum ${config.having_missing_subquery.num} needed`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingSubqueries: ${error.message}`);
  }
  
  return _remaining;
}