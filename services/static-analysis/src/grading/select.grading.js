// Import necessary utility functions
import { compareColumns, selectCountSubqueries } from "../utils/analysis.utils.js";
import { addFeedbackAndLog, deduct } from "../utils/grading.utils.js";

// Functions related to grading the SELECT section
// Grade the SELECT section of the SQL query
export function gradeSelectSection(_remaining, teacher_solution, student_solution, config, which_query) {
  try {
    // Ensure required parameters are defined
    if (!teacher_solution || !student_solution || !config || !which_query) {
      console.warn("Missing required inputs for SELECT grading");
      return _remaining;
    }
    
    console.log("Grading SELECT section with structures:");
    console.log("Teacher SELECT:", teacher_solution.select ? 
      JSON.stringify(teacher_solution.select).substring(0, 100) + "..." : "undefined");
    console.log("Student SELECT:", student_solution.select ? 
      JSON.stringify(student_solution.select).substring(0, 100) + "..." : "undefined");
    
    // Initialize with default empty objects if not present
    let select_correct = teacher_solution.select || { columns: {} };
    let select_student = student_solution.select || { columns: {} };
    
    // Add additional required properties that might be missing
    select_correct.aggregate_functions = select_correct.aggregate_functions || [];
    select_student.aggregate_functions = select_student.aggregate_functions || [];
    
    // Deduct points for each missing regular column
    _remaining = deductForMissingRegularColumns(_remaining, select_correct, select_student, config, which_query);
    
    // Deduct points for wrong columns in alias
    _remaining = deductForWrongAliasRegularColumns(_remaining, select_correct, select_student, config, which_query);
    
    // Deduct points for each missing column with a function
    _remaining = deductForMissingFunctionColumns(_remaining, select_correct, select_student, config, which_query);
    
    // Deduct points for each missing aggregate column
    _remaining = deductForMissingAggregateColumns(_remaining, select_correct, select_student, config, which_query);
    
    // Deduct points for insufficient subqueries if required
    if (config.select_subqueries_required?.status === "on") {
      _remaining = deductForInsufficientSubqueries(_remaining, select_student, config, which_query);
    }
    
    // Log grading completion for the SELECT section
    console.log(`[✅] SELECT: Section finished grading`);
    
    return _remaining;
  } catch (error) {
    console.error(`Error in SELECT grading: ${error.message}`);
    console.error(error.stack);
    return _remaining;
  }
}

// Deduct points for missing regular columns in SELECT section
function deductForMissingRegularColumns(_remaining, select_correct, select_student, config, which_query) {
  try {
    if (!config || !config.select_missing_regular_column || config.select_missing_regular_column.status !== "on") {
      return _remaining;
    }
    
    if (!select_correct || !select_student) {
      return _remaining;
    }
    
    const correctColumns = select_correct.columns || {};
    const studentColumns = select_student.columns || {};
    
    for (const column_name in correctColumns) {
      const column_content = correctColumns[column_name] === "" ? column_name : {};
      if (typeof column_content === "string" && !compareColumns(column_name, studentColumns)) {
        _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_regular_column);
        addFeedbackAndLog(`${which_query.value} - SELECT: Missing column ${column_name}`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingRegularColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Deduct points for missing regular columns in SELECT section
function deductForWrongAliasRegularColumns(_remaining, select_correct, select_student, config, which_query) {
  try {
    if (!config || !config.select_missing_regular_column || config.select_missing_regular_column.status !== "on") {
      return _remaining;
    }
    
    if (!select_correct || !select_student) {
      return _remaining;
    }
    
    const correctColumns = select_correct.columns || {};
    const studentColumns = select_student.columns || {};
    
    const existingColumnsCorrect = Object.entries(correctColumns)
      .filter(([column_name, value]) => typeof column_name === "string" && isNaN(column_name) && typeof value === "string")
      .map(([_, value]) => {
        let tempTryRemoveAlias = value.split(".");
        return tempTryRemoveAlias.length > 1 ? tempTryRemoveAlias[1] : value;
      });
      
    const existingColumnsStudent = Object.entries(studentColumns)
      .filter(([column_name, value]) => typeof column_name === "string" && isNaN(column_name) && typeof value === "string")
      .map(([_, value]) => {
        let tempTryRemoveAlias = value.split(".");
        return tempTryRemoveAlias.length > 1 ? tempTryRemoveAlias[1] : value;
      });
      
    for (const column_name in existingColumnsCorrect) {
      if (!existingColumnsStudent.includes(existingColumnsCorrect[column_name])) {
        let watIsMissing = existingColumnsCorrect[column_name];
        
        // Determine the order of columns as they appear in select_correct.columns
        let columnsOrder = Object.keys(correctColumns);
        // Find the index of the key that has the missing value
        let missingValueIndex = columnsOrder.findIndex(key => correctColumns[key] === watIsMissing);
        
        // If there is a column before the missing one, check if it's empty
        if (missingValueIndex > 0) {
          let previousColumnName = columnsOrder[missingValueIndex - 1];
          if (correctColumns[previousColumnName] === '') {
            // If the previous column is empty, include its name before the missing one
            watIsMissing = previousColumnName + ',' + watIsMissing;
          }
        }
        
        addFeedbackAndLog(`[WARNING] - ${which_query.value} - SELECT: Missing column ${watIsMissing} with alias`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForWrongAliasRegularColumns: ${error.message}`);
  }
  
  return _remaining;
}

function isSubquery(columnContent) {
  // Determine if the given column content represents a subquery
  if (!columnContent) {
    return false;
  }
  
  return typeof columnContent === "object" && columnContent !== null && "select" in columnContent;
}

/**
 * Compare CASE statements with case-insensitive value matching
 * CASE values can be in different order and still be semantically equivalent
 */
function compareCaseStatements(requiredParams, studentParams) {
  try {
    // Extract all string literals from both CASE statements
    const extractLiterals = (params) => {
      const literals = [];
      
      const traverse = (obj) => {
        if (!obj) return;
        
        if (typeof obj === 'string') {
          literals.push(obj.toLowerCase().trim());
          return;
        }
        
        if (Array.isArray(obj)) {
          obj.forEach(item => traverse(item));
          return;
        }
        
        if (typeof obj === 'object') {
          // Handle literal objects
          if (obj.literal !== undefined) {
            const lit = typeof obj.literal === 'string' ? obj.literal.toLowerCase().trim() : obj.literal;
            literals.push(lit);
            return;
          }
          
          // Traverse all properties
          for (const val of Object.values(obj)) {
            traverse(val);
          }
        }
      };
      
      traverse(params);
      return literals;
    };
    
    const requiredLiterals = extractLiterals(requiredParams);
    const studentLiterals = extractLiterals(studentParams);
    
    // Check if all required literals are present in student's CASE (order-independent)
    const allRequiredPresent = requiredLiterals.every(req => 
      studentLiterals.some(stu => {
        if (typeof req === 'string' && typeof stu === 'string') {
          return req === stu;
        }
        return req === stu;
      })
    );
    
    if (allRequiredPresent && requiredLiterals.length > 0) {
      console.log("[INFO] CASE statement match found (case-insensitive, order-independent)");
      return true;
    }
    
    // Fall back to standard comparison
    return compareFunctionParameters(requiredParams, studentParams);
  } catch (error) {
    console.error(`Error in compareCaseStatements: ${error.message}`);
    return false;
  }
}

// Deduct points for missing function columns in SELECT section
function deductForMissingFunctionColumns(_remaining, select_correct, select_student, config, which_query) {
  try {
    if (!config || !config.select_missing_function_column || config.select_missing_function_column.status !== "on") {
      return _remaining;
    }
    
    if (!select_correct || !select_student) {
      return _remaining;
    }
    
    const correctColumns = select_correct.columns || {};
    const studentColumns = select_student.columns || {};
    
    // Check DISTINCT keyword
    let queryCorrectString = select_correct.original_query ? JSON.stringify(select_correct.original_query) : "";
    let queryStudentString = select_student.original_query ? JSON.stringify(select_student.original_query) : "";
    
    if (queryCorrectString && (queryCorrectString.includes("distinct") || queryCorrectString.includes("DISTINCT"))) {
      if (queryStudentString && (!queryStudentString.includes("distinct") && !queryStudentString.includes("DISTINCT"))) {
        _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
        addFeedbackAndLog(`${which_query.value} - SELECT: Missing DISTINCT keyword`);
      }
    }
    
    if (queryStudentString && (queryStudentString.includes("distinct") || queryStudentString.includes("DISTINCT"))) {
      if (queryCorrectString && (!queryCorrectString.includes("distinct") && !queryCorrectString.includes("DISTINCT"))) {
        _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
        addFeedbackAndLog(`${which_query.value} - SELECT: Incorrect DISTINCT keyword`);
      }
    }
    
    // Create a map of required functions and their parameters from the correct solution
    let requiredFunctions = new Map();
    for (const column_name in correctColumns) {
      const correctColumnContent = correctColumns[column_name];
      if (typeof correctColumnContent === "object" && correctColumnContent !== null && !isSubquery(correctColumnContent)) {
        for (const [functionName, functionParameters] of Object.entries(correctColumnContent)) {
          requiredFunctions.set(column_name, { functionName, functionParameters });
        }
      }
    }
    
    // Check each required function and its parameters in the student's submission
    for (let [columnName, { functionName: requiredFunction, functionParameters: requiredParameters }] of requiredFunctions.entries()) {
      let found = false;
      const studentColumnContent = studentColumns[columnName];
      
      if (studentColumnContent && typeof studentColumnContent === "object" && studentColumnContent !== null && !isSubquery(studentColumnContent)) {
        const studentFunctionName = Object.keys(studentColumnContent)[0];
        const studentFunctionParameters = studentColumnContent[studentFunctionName];
        
        // Special handling for CASE statements - compare values case-insensitively
        if (normalizeFunctionName(requiredFunction) === 'case' && normalizeFunctionName(studentFunctionName) === 'case') {
          found = compareCaseStatements(requiredParameters, studentFunctionParameters);
        }
        // Adjust comparison logic for cases with single parameter functions
        else if (normalizeFunctionName(requiredFunction) === normalizeFunctionName(studentFunctionName) && compareFunctionParameters(requiredParameters, studentFunctionParameters)) {
          found = true;
        }
      }
      
      // Also check if it exists anywhere in student columns with different alias
      if (!found) {
        for (const studentCol in studentColumns) {
          const studentColContent = studentColumns[studentCol];
          if (studentColContent && typeof studentColContent === "object" && studentColContent !== null && !isSubquery(studentColContent)) {
            const studentFuncName = Object.keys(studentColContent)[0];
            const studentFuncParams = studentColContent[studentFuncName];
            
            // Special handling for CASE statements
            if (normalizeFunctionName(requiredFunction) === 'case' && normalizeFunctionName(studentFuncName) === 'case') {
              if (compareCaseStatements(requiredParameters, studentFuncParams)) {
                found = true;
                break;
              }
            }
            else if (normalizeFunctionName(requiredFunction) === normalizeFunctionName(studentFuncName) && 
                compareFunctionParameters(requiredParameters, studentFuncParams)) {
              found = true;
              break;
            }
          }
        }
      }
      
      if (!found && (!select_student.aggregate_functions || !select_student.aggregate_functions.some(fn => normalizeFunctionName(fn) === normalizeFunctionName(requiredFunction)))) {
        _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
        const formattedParams = formatParameterForDisplay(requiredParameters);
        addFeedbackAndLog(
          `${which_query.value} - SELECT: Missing or incorrect function column. Expected ${requiredFunction}(${formattedParams})`
        );
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingFunctionColumns: ${error.message}`);
  }
  
  return _remaining;
}

function compareFunctionParameters(requiredParameters, studentParameters) {
  try {
    // Handle arrays (including CASE statement values)
    if (Array.isArray(requiredParameters) && Array.isArray(studentParameters)) {
      // For CASE statements, compare case-insensitively and allow different orderings
      const normalizedRequired = requiredParameters.map(p => 
        typeof p === 'string' ? p.toLowerCase().trim() : p
      );
      const normalizedStudent = studentParameters.map(p => 
        typeof p === 'string' ? p.toLowerCase().trim() : p
      );
      
      // Check if all required values exist in student (order-independent for CASE)
      const allRequiredPresent = normalizedRequired.every(req => 
        normalizedStudent.some(stu => {
          if (typeof req === 'string' && typeof stu === 'string') {
            return req === stu;
          }
          return compareParameterValues(req, stu);
        })
      );
      
      if (allRequiredPresent) return true;
      
      // Fall back to strict comparison
      if (requiredParameters.length !== studentParameters.length) return false;
      return requiredParameters.every((param, idx) => 
        compareParameterValues(param, studentParameters[idx])
      );
    }
    
    // Handle objects (expressions like subtraction, addition, etc.)
    if (typeof requiredParameters === 'object' && requiredParameters !== null &&
        typeof studentParameters === 'object' && studentParameters !== null) {
      return compareExpressionObjects(requiredParameters, studentParameters);
    }
    
    // Handle simple string comparisons (case-insensitive)
    if (typeof requiredParameters === 'string' && typeof studentParameters === 'string') {
      return requiredParameters.toLowerCase().trim() === studentParameters.toLowerCase().trim();
    }
    
    return compareParameterValues(requiredParameters, studentParameters);
  } catch (error) {
    console.error(`Error in compareFunctionParameters: ${error.message}`);
    return false;
  }
}

function compareParameterValues(param1, param2) {
  if (typeof param1 === 'object' && param1 !== null &&
      typeof param2 === 'object' && param2 !== null) {
    return compareExpressionObjects(param1, param2);
  }
  // Case-insensitive string comparison
  if (typeof param1 === 'string' && typeof param2 === 'string') {
    return param1.toLowerCase().trim() === param2.toLowerCase().trim();
  }
  return normalizeColumnName(param1) === normalizeColumnName(param2);
}

function compareExpressionObjects(expr1, expr2) {
  try {
    // Direct JSON comparison
    if (JSON.stringify(expr1) === JSON.stringify(expr2)) {
      return true;
    }
    
    // Special handling for SUBSTRING with different syntaxes
    // Format 1: {"from":1,"for":1,"substring":"firstname"}
    // Format 2: {"substring":["firstname",1,1]}
    if (isSubstringObject(expr1) && isSubstringObject(expr2)) {
      return compareSubstringObjects(expr1, expr2);
    }
    
    // Check for arithmetic operations (sub, add, mul, div, mod)
    const arithmeticOps = ['sub', 'add', 'mul', 'div', 'mod', 'minus', 'plus'];
    
    for (const op of arithmeticOps) {
      if (expr1[op] && expr2[op]) {
        return compareArraysNormalized(expr1[op], expr2[op]);
      }
      // Handle operator name variations (e.g., 'sub' vs 'minus')
      if (op === 'sub' && expr1['minus'] && expr2[op]) {
        return compareArraysNormalized(expr1['minus'], expr2[op]);
      }
      if (op === 'sub' && expr1[op] && expr2['minus']) {
        return compareArraysNormalized(expr1[op], expr2['minus']);
      }
    }
    
    // Check for string functions (concat, substring, etc.)
    const stringFuncs = ['concat', 'concat_ws', 'substring', 'substr'];
    for (const func of stringFuncs) {
      if (expr1[func] && expr2[func]) {
        return compareFunctionArrays(expr1[func], expr2[func]);
      }
      // Handle substring variations
      if ((func === 'substring' || func === 'substr') && 
          (expr1['substring'] || expr1['substr']) && 
          (expr2['substring'] || expr2['substr'])) {
        const arr1 = expr1['substring'] || expr1['substr'];
        const arr2 = expr2['substring'] || expr2['substr'];
        return compareFunctionArrays(arr1, arr2);
      }
    }
    
    // Try normalizing all string values in both objects
    const normalizedExpr1 = JSON.stringify(expr1).toLowerCase();
    const normalizedExpr2 = JSON.stringify(expr2).toLowerCase();
    
    return normalizedExpr1 === normalizedExpr2;
  } catch (error) {
    console.error(`Error comparing expression objects: ${error.message}`);
    return false;
  }
}

function isSubstringObject(obj) {
  if (typeof obj !== 'object' || obj === null) return false;
  
  // Format 1: {"from":1,"for":1,"substring":"columnname"}
  if (obj.substring && typeof obj.substring === 'string' && obj.from !== undefined) {
    return true;
  }
  
  // Format 2: {"substring":["columnname",1,1]}
  if (obj.substring && Array.isArray(obj.substring)) {
    return true;
  }
  
  return false;
}

function compareSubstringObjects(obj1, obj2) {
  try {
    // Extract normalized values from both formats
    let col1, start1, length1;
    let col2, start2, length2;
    
    // Parse obj1
    if (obj1.substring && typeof obj1.substring === 'string') {
      // Format: {"from":1,"for":1,"substring":"firstname"}
      col1 = normalizeColumnName(obj1.substring);
      start1 = obj1.from;
      length1 = obj1.for;
    } else if (obj1.substring && Array.isArray(obj1.substring)) {
      // Format: {"substring":["firstname",1,1]}
      col1 = normalizeColumnName(obj1.substring[0]);
      start1 = obj1.substring[1];
      length1 = obj1.substring[2];
    }
    
    // Parse obj2
    if (obj2.substring && typeof obj2.substring === 'string') {
      col2 = normalizeColumnName(obj2.substring);
      start2 = obj2.from;
      length2 = obj2.for;
    } else if (obj2.substring && Array.isArray(obj2.substring)) {
      col2 = normalizeColumnName(obj2.substring[0]);
      start2 = obj2.substring[1];
      length2 = obj2.substring[2];
    }
    
    // Compare normalized values
    return col1 === col2 && start1 === start2 && length1 === length2;
  } catch (error) {
    console.error(`Error comparing substring objects: ${error.message}`);
    return false;
  }
}

function compareFunctionArrays(arr1, arr2) {
  if (!Array.isArray(arr1) || !Array.isArray(arr2)) return false;
  
  // For substring, normalize the parameters
  // SUBSTRING(col FROM 1 FOR 1) vs SUBSTRING(col, 1, 1)
  const normalized1 = arr1.map(item => {
    if (typeof item === 'string') return normalizeColumnName(item);
    if (typeof item === 'object' && item !== null && item.literal !== undefined) return item.literal;
    return item;
  });
  
  const normalized2 = arr2.map(item => {
    if (typeof item === 'string') return normalizeColumnName(item);
    if (typeof item === 'object' && item !== null && item.literal !== undefined) return item.literal;
    return item;
  });
  
  // Compare length
  if (normalized1.length !== normalized2.length) {
    // Special case: substring with 3 params (col, start, length) is common
    // Try flexible comparison
    if (normalized1.length >= 1 && normalized2.length >= 1) {
      // At least column names should match
      return normalized1[0] === normalized2[0];
    }
    return false;
  }
  
  return normalized1.every((item, idx) => {
    if (typeof item === 'object' && typeof normalized2[idx] === 'object') {
      return compareExpressionObjects(item, normalized2[idx]);
    }
    return item === normalized2[idx];
  });
}

function compareArraysNormalized(arr1, arr2) {
  if (!Array.isArray(arr1) || !Array.isArray(arr2)) return false;
  if (arr1.length !== arr2.length) return false;
  
  return arr1.every((item, idx) => {
    if (typeof item === 'string' && typeof arr2[idx] === 'string') {
      return normalizeColumnName(item) === normalizeColumnName(arr2[idx]);
    }
    if (typeof item === 'object' && typeof arr2[idx] === 'object') {
      return compareExpressionObjects(item, arr2[idx]);
    }
    return item === arr2[idx];
  });
}

function normalizeColumnName(columnName) {
  if (typeof columnName !== 'string') return columnName;
  const withoutTablePrefix = columnName.includes('.') ? columnName.split('.')[1] : columnName;
  return withoutTablePrefix.toLowerCase();
}

function normalizeFunctionName(functionName) {
  if (typeof functionName !== 'string') return functionName;
  return functionName.toLowerCase();
}

function formatParameterForDisplay(param) {
  if (param === null || param === undefined) return 'null';
  
  if (typeof param === 'string') {
    return param.startsWith("'") || param.startsWith('"') ? param : `'${param}'`;
  }
  
  if (typeof param === 'number' || typeof param === 'boolean') {
    return String(param);
  }
  
  if (Array.isArray(param)) {
    return param.map(p => formatParameterForDisplay(p)).join(', ');
  }
  
  if (typeof param === 'object') {
    // Check for literal values
    if (param.literal !== undefined) {
      const lit = param.literal;
      return typeof lit === 'string' ? `'${lit}'` : String(lit);
    }
    
    for (const [key, value] of Object.entries(param)) {
      if (key === 'value' && typeof value === 'string') {
        return value.startsWith("'") || value.startsWith('"') ? value : `'${value}'`;
      }
      
      if (Array.isArray(value)) {
        if (key === 'count' || key === 'sum' || key === 'avg' || key === 'min' || key === 'max') {
          return `${key.toUpperCase()}(${value.map(v => formatParameterForDisplay(v)).join(', ')})`;
        }
        
        if (key === 'concat' || key === 'concat_ws') {
          return value.map(v => formatParameterForDisplay(v)).join(' || ');
        }
        
        if (key === 'substring' || key === 'substr') {
          return `SUBSTRING(${value.map(v => formatParameterForDisplay(v)).join(', ')})`;
        }
        
        if (value.length === 1 && typeof value[0] === 'string') {
          return value[0];
        }
        
        return value.map(v => formatParameterForDisplay(v)).join(', ');
      }
      
      if (typeof value === 'object' && value !== null) {
        return formatParameterForDisplay(value);
      }
      
      if (typeof value === 'string') {
        return value;
      }
    }
  }
  
  return String(param);
}

// Deduct points for missing aggregate columns in SELECT section
function deductForMissingAggregateColumns(_remaining, select_correct, select_student, config, which_query) {
  try {
    if (!config || !config.select_missing_aggregate_column || config.select_missing_aggregate_column.status !== "on") {
      return _remaining;
    }
    
    if (!select_correct || !select_student) {
      return _remaining;
    }
    
    const correctColumns = select_correct.columns || {};
    const studentColumns = select_student.columns || {};  
    
    // Create a map of required functions and columns from the correct solution
    let requiredFunctions = new Map();
    for (const column_name in correctColumns) {
      const correctColumnContent = correctColumns[column_name];
      if (typeof correctColumnContent === "object" && correctColumnContent !== null && !isSubquery(correctColumnContent)) {
        const functionName = Object.keys(correctColumnContent)[0];
        if (functionName) {
          const functionValue = correctColumnContent[functionName];
          requiredFunctions.set(functionName, functionValue);
        }
      }
    }
    
    // Check each required function-column pair in the student's submission
    for (let [requiredFunction, requiredColumn] of requiredFunctions) {
      let found = false;
      
      for (const studentColumn in studentColumns) {
        const studentColumnContent = studentColumns[studentColumn];
        
        if (
          typeof studentColumnContent === "object" &&
          studentColumnContent !== null &&
          !isSubquery(studentColumnContent) &&
          select_student.aggregate_functions &&
          select_student.aggregate_functions.some(fn => normalizeFunctionName(fn) === normalizeFunctionName(Object.keys(studentColumnContent)[0]))
        ) {
          const studentFunctionName = Object.keys(studentColumnContent)[0];
          const studentFunctionValue = studentColumnContent[studentFunctionName];
          
          if (normalizeFunctionName(requiredFunction) === normalizeFunctionName(studentFunctionName) && 
              compareFunctionParameters(requiredColumn, studentFunctionValue)) {
            found = true;
            break;
          }
        }
      }
      
      if (!found && select_student.aggregate_functions && 
          select_student.aggregate_functions.some(fn => normalizeFunctionName(fn) === normalizeFunctionName(requiredFunction))) {
        _remaining = deduct(_remaining, config.clause_points_select, config.select_missing_function_column);
        const columnDisplay = formatParameterForDisplay(requiredColumn);
        addFeedbackAndLog(`${which_query.value} - SELECT: Missing or incorrect aggregate column. Expected ${requiredFunction}(${columnDisplay})`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingAggregateColumns: ${error.message}`);
  }
  
  return _remaining;
}

// Deduct points for insufficient subqueries in SELECT section
function deductForInsufficientSubqueries(_remaining, select_student, config, which_query) {
  try {
    if (!config || !config.select_subqueries_required || config.select_subqueries_required.status !== "on") {
      return _remaining;
    }
    
    if (!select_student) {
      return _remaining;
    }
    
    let numberOfSubqueries = 0;
    
    if (select_student.parsed && select_student.clause_select && Array.isArray(select_student.clause_select)) {
      for (const column of select_student.clause_select) {
        numberOfSubqueries += selectCountSubqueries(column);
      }
    }
    
    if (which_query.status) {
      if (numberOfSubqueries > config.select_subqueries_required.num) {
        _remaining = deduct(_remaining, config.clause_points_where, config.select_subqueries_required);
        addFeedbackAndLog(`${which_query.value} - SELECT: Too many subqueries used, maximum ${config.select_subqueries_required.num} allowed`);
      }
      
      if (numberOfSubqueries < config.select_subqueries_required.num) {
        _remaining = deduct(_remaining, config.clause_points_where, config.select_subqueries_required);
        addFeedbackAndLog(`${which_query.value} - SELECT: Too few subqueries used, minimum ${config.select_subqueries_required.num} needed`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForInsufficientSubqueries: ${error.message}`);
  }
  
  return _remaining;
}