// Import necessary utility functions
import { addFeedbackAndLog, deduct } from "../utils/grading.utils.js";

// Functions related to grading the ORDER BY section

/**
 * Extract alias mappings from SELECT clause
 * Returns a map of alias -> original column name
 */
function extractSelectAliases(selectClause) {
  const aliasMap = new Map();
  
  if (!selectClause || !selectClause.columns) return aliasMap;
  
  const columns = selectClause.columns;
  
  for (const [alias, value] of Object.entries(columns)) {
    if (typeof value === 'string' && alias !== value) {
      // alias -> original column (normalize both to lowercase)
      const normalizedAlias = alias.toLowerCase();
      let normalizedValue = value.toLowerCase();
      
      // Remove table prefix if present
      if (normalizedValue.includes('.')) {
        normalizedValue = normalizedValue.split('.').pop();
      }
      
      aliasMap.set(normalizedAlias, normalizedValue);
      // Also store reverse mapping
      aliasMap.set(normalizedValue, normalizedAlias);
    }
  }
  
  return aliasMap;
}

/**
 * Check if two column names are equivalent (considering aliases)
 */
function areColumnsEquivalent(col1, col2, aliasMap) {
  if (!col1 || !col2) return false;
  
  const norm1 = col1.toLowerCase();
  const norm2 = col2.toLowerCase();
  
  // Direct match
  if (norm1 === norm2) return true;
  
  // Check alias mapping
  if (aliasMap.has(norm1) && aliasMap.get(norm1) === norm2) return true;
  if (aliasMap.has(norm2) && aliasMap.get(norm2) === norm1) return true;
  
  // Check if one is an alias of the other
  if (aliasMap.has(norm1)) {
    const resolved = aliasMap.get(norm1);
    if (resolved === norm2) return true;
  }
  if (aliasMap.has(norm2)) {
    const resolved = aliasMap.get(norm2);
    if (resolved === norm1) return true;
  }
  
  return false;
}

// Grade the ORDER BY section of the SQL query
export function gradeOrderBySection(_remaining, teacher_solution, student_solution, config, which_query) {
  try {
    // Safety checks for required inputs
    if (!teacher_solution || !student_solution || !config) {
      console.warn("Missing required inputs for ORDER BY grading");
      return _remaining;
    }
    
    console.log("Grading ORDER BY section with structures:");
    console.log("Teacher ORDER BY:", teacher_solution.order ? 
      JSON.stringify(teacher_solution.order).substring(0, 100) + "..." : "undefined");
    console.log("Student ORDER BY:", student_solution.order ? 
      JSON.stringify(student_solution.order).substring(0, 100) + "..." : "undefined");
    
    // Initialize with default objects if order is missing
    let orderby_correct = teacher_solution.order || { columns: [], clause_orderby: [] };
    let orderby_student = student_solution.order || { columns: [], clause_orderby: [] };
    
    // Ensure columns and clause_orderby are arrays
    orderby_correct.columns = Array.isArray(orderby_correct.columns) ? orderby_correct.columns : [];
    orderby_student.columns = Array.isArray(orderby_student.columns) ? orderby_student.columns : [];
    
    orderby_correct.clause_orderby = Array.isArray(orderby_correct.clause_orderby) ? orderby_correct.clause_orderby : [];
    orderby_student.clause_orderby = Array.isArray(orderby_student.clause_orderby) ? orderby_student.clause_orderby : [];
    
    // Remove from columns if exists dot everything after including the dot
    orderby_correct.columns = orderby_correct.columns.map((column) => 
      typeof column === 'string' && column.includes(".") ? column.split(".")[1] : column
    );
    
    orderby_student.columns = orderby_student.columns.map((column) => 
      typeof column === 'string' && column.includes(".") ? column.split(".")[1] : column
    );
    
    // Extract alias mappings from both SELECT clauses for alias-aware comparison
    const teacherAliases = extractSelectAliases(teacher_solution.select);
    const studentAliases = extractSelectAliases(student_solution.select);
    
    // Merge alias maps for comprehensive lookup
    const combinedAliases = new Map([...teacherAliases, ...studentAliases]);
    
    // Deduct points for each missing column in ORDER BY
    _remaining = deductForMissingOrderByColumns(_remaining, orderby_correct, orderby_student, config, which_query, combinedAliases);
    
    // Deduct points for each column with incorrect sorting order (ASC/DESC)
    _remaining = deductForWrongSortOrder(_remaining, orderby_correct, orderby_student, config, which_query, combinedAliases);
    
    // Deduct points for incorrect column order in ORDER BY
    _remaining = deductForWrongColumnOrder(_remaining, orderby_correct, orderby_student, config, which_query, combinedAliases);
    
    // Log grading completion for the ORDER BY section
    console.log(`[✅] ORDER BY: Section finished grading`);
    
    return _remaining;
  } catch (error) {
    console.error(`Error in ORDER BY grading: ${error.message}`);
    console.error(error.stack);
    return _remaining;
  }
}

// Deduct points for missing columns in ORDER BY section
function deductForMissingOrderByColumns(_remaining, orderby_correct, orderby_student, config, which_query, aliasMap) {
  try {
    if (!config || !config.orderby_each_missing_column || config.orderby_each_missing_column.status !== "on") {
      return _remaining;
    }
    
    // Ensure columns are arrays
    const correctColumns = Array.isArray(orderby_correct?.columns) ? orderby_correct.columns : [];
    const studentColumns = Array.isArray(orderby_student?.columns) ? orderby_student.columns : [];
    
    for (const column of correctColumns) {
      // Check if column exists directly or via alias
      const hasColumn = studentColumns.some(studentCol => 
        areColumnsEquivalent(column, studentCol, aliasMap || new Map())
      );
      
      if (!hasColumn) {
        _remaining = deduct(_remaining, config.clause_points_orderby, config.orderby_each_missing_column);
        addFeedbackAndLog(`${which_query.value} - ORDER BY: Missing column ${column}`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForMissingOrderByColumns: ${error.message}`);
  }
  
  return _remaining;
}

/**
 * Normalize sort order - undefined/null/missing defaults to 'asc' in SQL
 */
function normalizeSortOrder(sort) {
  if (!sort || sort === 'undefined' || sort === undefined || sort === null) {
    return 'asc';
  }
  return sort.toLowerCase();
}

// Deduct points for incorrect sorting order in ORDER BY section
function deductForWrongSortOrder(_remaining, orderby_correct, orderby_student, config, which_query, aliasMap) {
  try {
    if (!config || !config.orderby_each_wrong_ascdesc || config.orderby_each_wrong_ascdesc.status !== "on") {
      return _remaining;
    }
    
    // Ensure clause_orderby are arrays
    const correctOrderBy = Array.isArray(orderby_correct?.clause_orderby) ? orderby_correct.clause_orderby : [];
    const studentOrderBy = Array.isArray(orderby_student?.clause_orderby) ? orderby_student.clause_orderby : [];
    
    for (const correct_order of correctOrderBy) {
      // Skip invalid entries
      if (!correct_order || typeof correct_order !== 'object') continue;
      
      // Find matching student order considering aliases
      const student_order = studentOrderBy.find((order) => {
        if (!order || typeof order !== 'object') return false;
        return areColumnsEquivalent(correct_order.value, order.value, aliasMap || new Map());
      });
      
      if (!student_order) continue;
      
      // Normalize sort orders - undefined defaults to ASC in SQL
      const normalizedCorrectSort = normalizeSortOrder(correct_order.sort);
      const normalizedStudentSort = normalizeSortOrder(student_order.sort);
      
      if (normalizedStudentSort !== normalizedCorrectSort) {
        _remaining = deduct(_remaining, config.clause_points_orderby, config.orderby_each_wrong_ascdesc);
        addFeedbackAndLog(`${which_query.value} - ORDER BY: Column ${student_order.value} should be sorted ${normalizedCorrectSort}`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForWrongSortOrder: ${error.message}`);
  }
  
  return _remaining;
}

// Deduct points for incorrect column order in ORDER BY section
function deductForWrongColumnOrder(_remaining, orderby_correct, orderby_student, config, which_query, aliasMap) {
  try {
    if (!config || !config.orderby_each_wrong_column_order || config.orderby_each_wrong_column_order.status !== "on") {
      return _remaining;
    }
    
    // Ensure columns are arrays
    const correctColumns = Array.isArray(orderby_correct?.columns) ? orderby_correct.columns : [];
    const studentColumns = Array.isArray(orderby_student?.columns) ? orderby_student.columns : [];
    
    for (let i = 0; i < correctColumns.length; i++) {
      const correct_column = correctColumns[i];
      const student_column = studentColumns[i];
      
      // Use alias-aware comparison
      const isEquivalent = student_column && areColumnsEquivalent(correct_column, student_column, aliasMap || new Map());
      
      if (!student_column || !isEquivalent) {
        _remaining = deduct(_remaining, config.clause_points_orderby, config.orderby_each_wrong_column_order);
        addFeedbackAndLog(`${which_query.value} - ORDER BY: Column ${i + 1} should be ${correct_column} but is ${student_column || "missing"}`);
      }
    }
  } catch (error) {
    console.error(`Error in deductForWrongColumnOrder: ${error.message}`);
  }
  
  return _remaining;
}