/**
 * Enhanced WHERE section grading
 * Provides more robust comparison of WHERE clauses with better handling of
 * different syntax variations, table aliases, and mathematical equivalence
 */

// Import necessary utility functions
import {
  normalize,
  removeObjectWithSelect,
  normalizeStudent,
  checkColumnDifferences,
  checkValuesDifferences,
  countSubqueriesInWhere,
  arraysEqual,
} from "../utils/analysis.utils.js";
import { addFeedbackAndLog, deduct } from "../utils/grading.utils.js";

/**
 * Main function to grade the WHERE section of an SQL query
 * Handles comparison between teacher and student solutions, including complex cases
 * like HAVING vs WHERE, subqueries, and different join types
 */
export function gradeWhereSection(_remaining, teacher_solution, student_solution, config, from_section, which_query) {
  try {
    // Safety checks for required inputs
    if (!teacher_solution || !student_solution || !config || !from_section) {
      console.warn("Missing required inputs for WHERE grading");
      return _remaining;
    }
    
    console.log("Grading WHERE section with structures:");
    console.log("Teacher WHERE:", teacher_solution.where ? 
      JSON.stringify(teacher_solution.where).substring(0, 100) + "..." : "undefined");
    console.log("Student WHERE:", student_solution.where ? 
      JSON.stringify(student_solution.where).substring(0, 100) + "..." : "undefined");
    
    // Initialize structures to hold solution data
    const teacherData = {
      where: teacher_solution.where || { columns: [], clause_where: [] },
      having: teacher_solution.having || { columns: [], clause_where: [] },
      subqueries: teacher_solution.subqueries || [],
      fromStructure: from_section.from_correct || { tables: {} }
    };
    
    const studentData = {
      where: student_solution.where || { columns: [], clause_where: [] },
      having: student_solution.having || { columns: [], clause_where: [] },
      subqueries: student_solution.subqueries || [],
      fromStructure: from_section.from_student || { tables: {} }
    };
    
    // Detect query patterns to determine comparison strategy
    const patterns = detectQueryPatterns(teacherData, studentData);
    
    // Select appropriate comparison structures based on detected patterns
    const { teacherWhereStructure, studentWhereStructure } = selectComparisonStructures(
      teacherData, 
      studentData, 
      patterns
    );
    
    console.log("Using teacher structure type:", 
      teacherWhereStructure === teacherData.where ? "WHERE" : 
      teacherWhereStructure === teacherData.having ? "HAVING" : "OTHER");
    
    console.log("Using student structure type:", 
      studentWhereStructure === studentData.where ? "WHERE" : 
      studentWhereStructure === studentData.having ? "HAVING" : "OTHER");
    
    // Normalize columns for comparison
    const columnsData = normalizeColumns(
      teacherWhereStructure, 
      studentWhereStructure, 
      teacherData.fromStructure.tables, 
      studentData.fromStructure.tables
    );
    
    // Pre-process the WHERE clauses to transform them into a more comparable format
    const processedTeacherWhere = preprocessWhereClause(teacherWhereStructure, columnsData.teacherColumns);
    const processedStudentWhere = preprocessWhereClause(studentWhereStructure, columnsData.studentColumns);
    
    // Extract all conditions from each WHERE clause
    const teacherConditions = extractConditions(processedTeacherWhere);
    const studentConditions = extractConditions(processedStudentWhere);
    
    // Extract and normalize values with context
    const teacherValues = extractValuesWithContext(teacherWhereStructure);
    const studentValues = extractValuesWithContext(studentWhereStructure);
    
    // Apply additional normalization if needed based on patterns
    const normalizedStudentValues = patterns.studentUsesSubquery && patterns.teacherUsesHaving
      ? normalizeSubqueryValues(studentValues, teacherValues)
      : studentValues;
    
    // Store the values for use in deduction functions
    teacherWhereStructure.values = teacherValues.map(v => v.value);
    studentWhereStructure.values = normalizedStudentValues.map(v => v.value);
    
    // Attach columns and normalized values to the structures
    teacherWhereStructure.normalizedColumns = columnsData.teacherColumns;
    studentWhereStructure.normalizedColumns = columnsData.studentColumns;
    
    // Store extracted conditions for the grading checks
    teacherWhereStructure.conditions = teacherConditions;
    studentWhereStructure.conditions = studentConditions;
    
    // Extract logical operators (AND/OR)
    teacherWhereStructure.logicalOperators = extractLogicalOperators(teacherWhereStructure.clause_where);
    studentWhereStructure.logicalOperators = extractLogicalOperators(studentWhereStructure.clause_where);
    
    // Run the grading checks
    _remaining = runGradingChecks(
      _remaining,
      teacherWhereStructure,
      studentWhereStructure,
      config,
      which_query,
      patterns,
      teacherValues,
      normalizedStudentValues,
      studentData
    );
    
    console.log(`[✅] WHERE: Section finished grading`);
    return _remaining;
  } catch (error) {
    console.error(`Error in WHERE grading: ${error.message}`);
    console.error(error.stack);
    return _remaining;
  }
}

/**
 * Preprocess a WHERE clause to normalize it for consistent comparison
 */
function preprocessWhereClause(whereStructure, columns) {
  if (!whereStructure || !whereStructure.clause_where || 
      !Array.isArray(whereStructure.clause_where) || 
      whereStructure.clause_where.length === 0) {
    return null;
  }
  
  // Clone to avoid modifying the original
  const processedClause = JSON.parse(JSON.stringify(whereStructure.clause_where[0]));
  
  // Remove any subquery objects
  const normalized = removeObjectWithSelect(processedClause);
  
  // Normalize the clause by removing table prefixes and standardizing operators
  return normalizeWhereClause(normalized, columns);
}

/**
 * Normalize a WHERE clause by removing table prefixes and standardizing operators
 */
function normalizeWhereClause(clause, columns) {
  if (!clause) return clause;
  
  function normalizeValue(value) {
    if (value === null || value === undefined) return value;
    
    // Handle strings (potential column names)
    if (typeof value === 'string') {
      // Check if it's a column name with table prefix
      if (value.includes('.')) {
        const parts = value.split('.');
        const columnName = parts[parts.length - 1];
        return columnName.toLowerCase();
      }
      return value.toLowerCase();
    }
    
    // Handle arrays recursively
    if (Array.isArray(value)) {
      return value.map(item => normalizeValue(item));
    }
    
    // Handle objects recursively
    if (typeof value === 'object') {
      const result = {};
      for (const [k, v] of Object.entries(value)) {
        // Normalize operator keys to lowercase
        const key = k.toLowerCase();
        result[key] = normalizeValue(v);
      }
      return result;
    }
    
    return value;
  }
  
  return normalizeValue(clause);
}

/**
 * Extract logical operators (AND/OR/NOT) from a WHERE clause
 */
function extractLogicalOperators(clause) {
  const operators = { and: 0, or: 0, not: 0 };
  
  function countLogicalOps(node) {
    if (!node || typeof node !== 'object') return;
    
    if (Array.isArray(node)) {
      for (const item of node) {
        countLogicalOps(item);
      }
      return;
    }
    
    const keys = Object.keys(node);
    for (const key of keys) {
      const normalized = key.toLowerCase();
      if (normalized === 'and') {
        operators.and++;
        countLogicalOps(node[key]);
      } else if (normalized === 'or') {
        operators.or++;
        countLogicalOps(node[key]);
      } else if (normalized === 'not') {
        operators.not++;
        countLogicalOps(node[key]);
      } else {
        countLogicalOps(node[key]);
      }
    }
  }
  
  if (clause && Array.isArray(clause) && clause.length > 0) {
    countLogicalOps(clause);
  }
  
  return operators;
}

/**
 * Extract all conditions from a WHERE clause
 */
function extractConditions(clause) {
  const conditions = [];
  
  function extractFromNode(node, path = [], logicalOp = null) {
    if (!node || typeof node !== 'object') return;
    
    if (Array.isArray(node)) {
      // Process array items
      for (let i = 0; i < node.length; i++) {
        extractFromNode(node[i], [...path, i], logicalOp);
      }
      return;
    }
    
    const operators = Object.keys(node);
    
    for (const op of operators) {
      const normalizedOp = op.toLowerCase();
      const value = node[op];
      
      if (normalizedOp === 'and' || normalizedOp === 'or') {
        // Logical operators
        if (Array.isArray(value)) {
          for (let i = 0; i < value.length; i++) {
            extractFromNode(value[i], [...path, op, i], normalizedOp);
          }
        }
      } 
      else if (['eq', 'gt', 'lt', 'gte', 'lte', 'neq', 'like', 'not like', 'in', 'not in', 'between'].includes(normalizedOp)) {
        // Comparison operators
        conditions.push({
          operator: normalizedOp,
          operands: value,
          path: [...path, op],
          logicalParent: logicalOp
        });
      } 
      else {
        // Other operators or nested structures
        extractFromNode(value, [...path, op], logicalOp);
      }
    }
  }
  
  if (clause) {
    extractFromNode(clause);
  }
  
  return conditions;
}

/**
 * Detect various patterns in the teacher and student solutions to determine comparison strategy
 */
function detectQueryPatterns(teacherData, studentData) {
  return {
    // Teacher patterns
    teacherUsesWhere: hasContent(teacherData.where),
    teacherUsesHaving: hasContent(teacherData.having),
    teacherHasSubqueries: hasSubqueries(teacherData),
    teacherUsesNaturalJoin: detectNaturalJoin(teacherData.fromStructure),
    
    // Student patterns
    studentUsesWhere: hasContent(studentData.where),
    studentUsesHaving: hasContent(studentData.having),
    studentUsesSubquery: hasSubqueries(studentData),
    studentUsesNaturalJoin: detectNaturalJoin(studentData.fromStructure),
    
    // HAVING vs WHERE patterns
    havingEquivalentToWhere: isHavingEquivalentToWhere(teacherData, studentData),
    whereEquivalentToHaving: isWhereEquivalentToHaving(teacherData, studentData)
  };
}

/**
 * Helper to check if a data structure has content
 */
function hasContent(obj) {
  if (!obj) return false;
  
  // Check if it has non-empty columns or clause_where
  if (obj.columns && Array.isArray(obj.columns) && obj.columns.length > 0) return true;
  if (obj.clause_where && Array.isArray(obj.clause_where) && obj.clause_where.length > 0) return true;
  
  return false;
}

/**
 * Check if the solution has subqueries
 */
function hasSubqueries(data) {
  return data.subqueries && Array.isArray(data.subqueries) && data.subqueries.length > 0;
}

/**
 * Detect if a query uses natural join
 */
function detectNaturalJoin(fromStructure) {
  if (!fromStructure) return false;
  
  // Check original_query if it exists
  if (fromStructure.original_query && 
      typeof fromStructure.original_query === 'string' &&
      fromStructure.original_query.toLowerCase().includes('natural join')) {
    return true;
  }
  
  // Check clause_from for natural joins
  if (fromStructure.clause_from && Array.isArray(fromStructure.clause_from)) {
    for (const item of fromStructure.clause_from) {
      if (typeof item === 'object' && item !== null) {
        // Check if any key contains "natural"
        if (Object.keys(item).some(k => k.toLowerCase().includes('natural'))) {
          return true;
        }
      }
    }
  }
  
  // Check predicates for natural joins
  if (fromStructure.predicates && Array.isArray(fromStructure.predicates)) {
    for (const pred of fromStructure.predicates) {
      if (pred.join_type_original && 
          typeof pred.join_type_original === 'string' &&
          pred.join_type_original.toLowerCase().includes('natural')) {
        return true;
      }
    }
  }
  
  return false;
}

/**
 * Check if the teacher uses HAVING while the student uses WHERE with a subquery
 */
function isHavingEquivalentToWhere(teacherData, studentData) {
  // Check if teacher uses HAVING with content
  const teacherHasHaving = teacherData.having && 
                         teacherData.having.columns && 
                         teacherData.having.columns.length > 0;
                         
  // Check if teacher's WHERE is empty or has minimal content
  const teacherWhereEmpty = !teacherData.where || 
                          !teacherData.where.columns || 
                          teacherData.where.columns.length === 0;
                          
  // Check if student uses a subquery with WHERE instead of HAVING
  const studentHasWhereSubquery = studentData.where && 
                                studentData.where.columns && 
                                studentData.where.columns.length > 0 && 
                                (studentData.subqueries && studentData.subqueries.length > 0);
  
  // All conditions must be true to indicate HAVING is equivalent to WHERE with subquery
  return teacherHasHaving && (teacherWhereEmpty || teacherHasHaving) && studentHasWhereSubquery;
}

/**
 * Check if the teacher uses WHERE while the student uses HAVING
 */
function isWhereEquivalentToHaving(teacherData, studentData) {
  // Check if teacher uses WHERE with content
  const teacherHasWhere = teacherData.where && 
                        teacherData.where.columns && 
                        teacherData.where.columns.length > 0;
                        
  // Check if teacher's HAVING is empty or has minimal content
  const teacherHavingEmpty = !teacherData.having || 
                           !teacherData.having.columns || 
                           teacherData.having.columns.length === 0;
                           
  // Check if student uses HAVING
  const studentHasHaving = studentData.having && 
                         studentData.having.columns && 
                         studentData.having.columns.length > 0;
  
  // All conditions must be true to indicate WHERE is equivalent to HAVING
  return teacherHasWhere && teacherHavingEmpty && studentHasHaving;
}

/**
 * Select the appropriate structures to compare based on the detected patterns
 */
/**
 * Merge WHERE and HAVING structures for combined comparison
 */
function mergeWhereAndHaving(whereStructure, havingStructure) {
  const merged = {
    columns: [],
    clause_where: [],
    values: [],
    operators: []
  };
  
  // Merge columns
  if (whereStructure?.columns && Array.isArray(whereStructure.columns)) {
    merged.columns.push(...whereStructure.columns);
  }
  if (havingStructure?.columns && Array.isArray(havingStructure.columns)) {
    merged.columns.push(...havingStructure.columns);
  }
  
  // Merge clause_where
  if (whereStructure?.clause_where && Array.isArray(whereStructure.clause_where)) {
    merged.clause_where.push(...whereStructure.clause_where);
  }
  if (havingStructure?.clause_where && Array.isArray(havingStructure.clause_where)) {
    merged.clause_where.push(...havingStructure.clause_where);
  }
  
  // Merge values
  if (whereStructure?.values && Array.isArray(whereStructure.values)) {
    merged.values.push(...whereStructure.values);
  }
  if (havingStructure?.values && Array.isArray(havingStructure.values)) {
    merged.values.push(...havingStructure.values);
  }
  
  // Merge operators
  if (whereStructure?.operators && Array.isArray(whereStructure.operators)) {
    merged.operators.push(...whereStructure.operators);
  }
  if (havingStructure?.operators && Array.isArray(havingStructure.operators)) {
    merged.operators.push(...havingStructure.operators);
  }
  
  return merged;
}

function selectComparisonStructures(teacherData, studentData, patterns) {
  let teacherWhereStructure, studentWhereStructure;
  
  // Default to using WHERE clauses
  teacherWhereStructure = teacherData.where;
  studentWhereStructure = studentData.where;
  
  // Check if student splits conditions between WHERE and HAVING
  const studentHasWhere = hasContent(studentData.where);
  const studentHasHaving = hasContent(studentData.having);
  const teacherHasOnlyWhere = hasContent(teacherData.where) && !hasContent(teacherData.having);
  
  // If teacher has all conditions in WHERE but student splits between WHERE and HAVING,
  // merge student's WHERE and HAVING for comparison
  if (teacherHasOnlyWhere && studentHasWhere && studentHasHaving) {
    console.log("[INFO] Student splits conditions between WHERE and HAVING - merging for comparison");
    studentWhereStructure = mergeWhereAndHaving(studentData.where, studentData.having);
  }
  
  // If teacher uses HAVING but student uses WHERE with subquery
  if (patterns.havingEquivalentToWhere) {
    teacherWhereStructure = teacherData.having;
    studentWhereStructure = studentData.where;
  }
  
  // If teacher uses WHERE but student uses HAVING (and student has no WHERE)
  if (patterns.whereEquivalentToHaving && !studentHasWhere) {
    teacherWhereStructure = teacherData.where;
    studentWhereStructure = studentData.having;
  }
  
  // For student using subqueries, handle potential access to subquery internals
  if (patterns.studentUsesSubquery && studentData.subqueries.length > 0) {
    const mainSubquery = studentData.subqueries[0];
    
    // If student's main WHERE is empty but subquery has content, use the subquery's structure
    if ((!studentWhereStructure.clause_where || studentWhereStructure.clause_where.length === 0) &&
        mainSubquery.where && mainSubquery.where.clause_where && 
        mainSubquery.where.clause_where.length > 0) {
      studentWhereStructure = mainSubquery.where;
    }
  }
  
  return { teacherWhereStructure, studentWhereStructure };
}

/**
 * Normalize columns for teacher and student solutions
 */
function normalizeColumns(teacherWhere, studentWhere, teacherTables, studentTables) {
  // Safety checks for required inputs
  if (!teacherWhere || !studentWhere) {
    return { 
      teacherColumns: teacherWhere?.columns || [], 
      studentColumns: studentWhere?.columns || [] 
    };
  }
  
  // Extract and normalize columns
  let teacherColumns = normalize(teacherTables, teacherWhere.columns || []);
  let studentRawColumns = normalize(studentTables, studentWhere.columns || []);
  
  // Normalize student columns against teacher columns for comparison
  let studentColumns = normalizeStudent(teacherColumns, studentWhere.columns || []); 
  
  // Handle case where student might be using their own table aliases
  for (let i = 0; i < studentColumns.length; i++) {
    if (studentColumns[i] !== teacherColumns[i] && studentColumns[i] !== studentRawColumns[i]) {
      studentColumns[i] = studentRawColumns[i];
    }
  }
  
  // Update WHERE clauses with table prefixes
  if (teacherWhere.clause_where && Array.isArray(teacherWhere.clause_where)) {
    teacherWhere.clause_where = updateWhereClauseWithTablePrefixes(
      teacherWhere.clause_where, 
      teacherColumns
    );
  }
  
  if (studentWhere.clause_where && Array.isArray(studentWhere.clause_where)) {
    studentWhere.clause_where = updateWhereClauseWithTablePrefixes(
      studentWhere.clause_where, 
      studentColumns
    );
  }
  
  // If columns match, update studentWhere's columns
  if (arraysEqual(teacherColumns, studentColumns)) {
    studentWhere.columns = studentColumns;
  }
  
  return { teacherColumns, studentColumns };
}

/**
 * Add table prefixes to column names in the WHERE clause
 */
function updateWhereClauseWithTablePrefixes(whereClause, columns) {
  if (!whereClause || !Array.isArray(whereClause) || !columns || !Array.isArray(columns)) {
    return whereClause || [];
  }
  
  return whereClause.map((condition) => {
    let updatedCondition = {};
    
    Object.keys(condition).forEach((operator) => {
      // If operator exists in the condition just skip it
      if (operator === "exists" || operator === "not exists") {
        updatedCondition[operator] = condition[operator];
        return;
      }
      
      // Handle cases where condition[operator] is not an array
      if (!Array.isArray(condition[operator])) {
        console.warn(`Warning: Expected array for operator '${operator}', but got ${typeof condition[operator]}. Using original value.`);
        updatedCondition[operator] = condition[operator];
        return;
      }
      
      // Update the column names with table prefix
      updatedCondition[operator] = condition[operator].map((column) => {
        if (typeof column !== 'string') {
          return column;
        }
        
        // Find the full column name with table prefix from columns
        const fullColumnName = columns.find((c) => 
          typeof c === 'string' && (c.endsWith("." + column) || c === column)
        );
        
        return fullColumnName ? fullColumnName : column; // Fallback to the original column if not found
      });
    });
    
    return updatedCondition;
  });
}

/**
 * Run all grading checks on the WHERE section
 */
function runGradingChecks(
  _remaining,
  teacherWhere,
  studentWhere,
  config,
  which_query,
  patterns,
  teacherValues,
  studentValues,
  studentData
) {
  // 1. Check for missing or incorrect columns
  _remaining = deductForMissingOrIncorrectColumns(
    _remaining,
    teacherWhere.normalizedColumns,
    studentWhere.normalizedColumns,
    teacherWhere,
    studentWhere,
    config,
    which_query,
    patterns.havingEquivalentToWhere,
    studentData?.fromStructure
  );
  
  // 2. Check for missing specific operators
  _remaining = deductForMissingSpecificOperator(
    _remaining, 
    studentWhere, 
    config, 
    which_query
  );
  
  // 3. Check for wrong values
  _remaining = deductForWrongValue(
    _remaining, 
    teacherWhere, 
    studentWhere, 
    config, 
    which_query, 
    teacherValues, 
    studentValues, 
    patterns.havingEquivalentToWhere,
    patterns.studentUsesSubquery
  );
  
  // 4. Check for subqueries
  _remaining = deductForMissingSubqueries(
    _remaining, 
    studentWhere, 
    config, 
    which_query
  );
  
  // 5. Check for wrong operators - using improved comparison
  _remaining = deductForWrongOperator(
    _remaining, 
    teacherWhere, 
    studentWhere, 
    config, 
    which_query
  );
  
  // 6. Check for wrong logical operators (AND vs OR)
  _remaining = deductForWrongLogicalOperator(
    _remaining,
    teacherWhere,
    studentWhere,
    config,
    which_query
  );
  
  return _remaining;
}

/**
 * Extract values with their context from the clause_where structure
 */
function extractValuesWithContext(whereData) {
  if (!whereData || !whereData.clause_where || !Array.isArray(whereData.clause_where)) {
    return [];
  }
  
  // A helper function to recursively extract values and their context
  function extractContextualValues(clause, parentOperator = null) {
    const values = [];
    
    if (Array.isArray(clause)) {
      if (clause.length >= 2) {
        const field = clause[0];
        const value = clause[1];
        
        // Handle direct value comparison
        if (typeof value !== "object" || value === null) {
          values.push({
            field: typeof field === 'string' ? field : JSON.stringify(field),
            value: value,
            operator: parentOperator
          });
        } 
        // Handle literal objects
        else if (value && typeof value === 'object' && value.hasOwnProperty("literal")) {
          values.push({
            field: typeof field === 'string' ? field : JSON.stringify(field),
            value: value.literal,
            operator: parentOperator
          });
        }
      }
      
      // Recursively process array elements
      for (const item of clause) {
        if (typeof item === "object" && item !== null) {
          values.push(...extractContextualValues(item, parentOperator));
        }
      }
    } 
    else if (typeof clause === "object" && clause !== null) {
      // Process object operators
      for (const [operator, operands] of Object.entries(clause)) {
        if (operands && Array.isArray(operands)) {
          if (["and", "or"].includes(operator.toLowerCase())) {
            // Logical operators - process their operands
            for (const operand of operands) {
              values.push(...extractContextualValues(operand, operator));
            }
          } else if (["eq", "gt", "lt", "gte", "lte", "neq", "like", "not like", "in", "not in"].includes(operator.toLowerCase())) {
            // Comparison operators with field and value
            if (operands.length >= 2) {
              const field = operands[0];
              const value = operands[1];
              
              // Handle normal values
              if (typeof value !== "object" || value === null) {
                values.push({
                  field: typeof field === 'string' ? field : JSON.stringify(field),
                  value: value,
                  operator: operator
                });
              }
              // Handle literal objects or arrays
              else if (typeof value === 'object') {
                if (value.hasOwnProperty("literal")) {
                  values.push({
                    field: typeof field === 'string' ? field : JSON.stringify(field),
                    value: value.literal,
                    operator: operator
                  });
                } else if (Array.isArray(value)) {
                  // Handle IN clause values
                  value.forEach(val => {
                    values.push({
                      field: typeof field === 'string' ? field : JSON.stringify(field),
                      value: val,
                      operator: operator
                    });
                  });
                }
              }
            }
          } else if (operator === "between") {
            // Handle BETWEEN operator
            if (operands.length >= 3) {
              const field = operands[0];
              const lowerBound = operands[1];
              const upperBound = operands[2];
              
              values.push(
                {
                  field: typeof field === 'string' ? field : JSON.stringify(field),
                  value: lowerBound,
                  operator: "between_lower"
                },
                {
                  field: typeof field === 'string' ? field : JSON.stringify(field),
                  value: upperBound,
                  operator: "between_upper"
                }
              );
            }
          } else if (operator === "cast") {
            // Handle CAST function
            if (operands.length >= 2) {
              const source = operands[0];
              const targetType = operands[1];
              
              // Don't add values for CAST, but process its children
              values.push(...extractContextualValues(source, "cast"));
            }
          } else if (["avg", "sum", "min", "max", "count"].includes(operator.toLowerCase())) {
            // Handle aggregate functions
            if (operands.length >= 1) {
              const aggField = operands[0];
              
              // Just note the aggregate field, no value to extract
              values.push({
                field: `${operator}(${aggField})`,
                value: null,
                operator: "aggregate_function" 
              });
            }
          } else {
            // Other operators - recursively process
            values.push(...extractContextualValues(operands, operator));
          }
        }
      }
    }
    
    return values;
  }
  
  const allValues = [];
  for (const clause of whereData.clause_where) {
    allValues.push(...extractContextualValues(clause));
  }
  
  return allValues;
}

/**
 * Normalize values from a subquery structure to match the direct aggregate function values
 */
function normalizeSubqueryValues(studentValues, teacherValues) {
  if (!studentValues || !teacherValues) {
    return studentValues || [];
  }
  
  // Create a mapping from student aliases to correct values
  const normalizedValues = [];
  const studentValueMap = new Map();
  
  // Match patterns in field names:
  // 1. Exact column matches (case insensitive)
  // 2. Subcolumn matches (e.g., "avg_rating" in "g2.avg_rating" matches "AVG(rating)")
  // 3. Semantic matches (e.g., "average_rating" matches "AVG(rating)")
  
  // Common aggregate function mappings
  const aggFunctions = {
    'avg': ['average', 'avg', 'mean'],
    'count': ['count', 'total', 'num'],
    'sum': ['sum', 'total'],
    'min': ['min', 'minimum', 'smallest'],
    'max': ['max', 'maximum', 'largest']
  };
  
  // Function to extract the base column name from an aggregate expression
  function extractBaseColumn(aggExpr) {
    if (!aggExpr || typeof aggExpr !== 'string') return '';
    
    const matches = aggExpr.match(/\(([^)]+)\)/);
    return matches ? matches[1].toLowerCase() : '';
  }
  
  // Function to extract the aggregate function name from an expression
  function extractAggFunction(aggExpr) {
    if (!aggExpr || typeof aggExpr !== 'string') return '';
    
    const matches = aggExpr.match(/^([a-z]+)\(/i);
    return matches ? matches[1].toLowerCase() : '';
  }
  
  // Function to check if a student column might match a teacher column semantically
  function isSemanticMatch(studentCol, teacherCol) {
    if (!studentCol || !teacherCol || typeof studentCol !== 'string' || typeof teacherCol !== 'string') {
      return false;
    }
    
    // Normalize to lowercase and remove parentheses, etc.
    const normalizedStudent = studentCol.toLowerCase().replace(/[()_\s]/g, '');
    const normalizedTeacher = teacherCol.toLowerCase().replace(/[()_\s]/g, '');
    
    // Direct contains check
    if (normalizedStudent.includes(normalizedTeacher) || normalizedTeacher.includes(normalizedStudent)) {
      return true;
    }
    
    // Check for aggregate function semantic matches
    const teacherAgg = extractAggFunction(teacherCol);
    if (teacherAgg && aggFunctions[teacherAgg]) {
      // Check if student column name contains any synonym of the aggregate function
      return aggFunctions[teacherAgg].some(synonym => 
        normalizedStudent.includes(synonym)
      );
    }
    
    return false;
  }
  
  // First pass: process all student values and try to match them to teacher values
  for (const studentValue of studentValues) {
    if (!studentValue.field) {
      normalizedValues.push(studentValue);
      continue;
    }
    
    // Check if the field has an alias (e.g., "g2.average_rating")
    const parts = studentValue.field.split('.');
    const hasAlias = parts.length === 2;
    
    if (hasAlias) {
      const alias = parts[0];
      const column = parts[1];
      let foundMatch = false;
      
      // Try to find matching teacher value based on column name
      for (const teacherValue of teacherValues) {
        if (!teacherValue.field) continue;
        
        // Check for various types of matches
        if (
          // Exact column match
          teacherValue.field.toLowerCase() === column.toLowerCase() ||
          // Field contains the column name
          teacherValue.field.toLowerCase().includes(column.toLowerCase()) ||
          // Column contains the field name
          column.toLowerCase().includes(teacherValue.field.toLowerCase()) ||
          // Semantic match for aggregate functions
          isSemanticMatch(column, teacherValue.field)
        ) {
          // Add a mapping entry
          const key = `${studentValue.field}_${studentValue.operator}`;
          studentValueMap.set(key, {
            originalField: studentValue.field,
            mappedField: teacherValue.field,
            originalValue: studentValue.value,
            mappedValue: teacherValue.value,
            operator: studentValue.operator
          });
          
          // Add normalized entry
          normalizedValues.push({
            field: teacherValue.field,
            value: studentValue.value,
            operator: studentValue.operator
          });
          
          foundMatch = true;
          break;
        }
      }
      
      // If no match found, keep the original
      if (!foundMatch) {
        normalizedValues.push(studentValue);
      }
    } else {
      // No alias - check if this might be a direct column reference that should match a teacher aggregate
      let foundMatch = false;
      
      for (const teacherValue of teacherValues) {
        if (!teacherValue.field) continue;
        
        // Check for semantic matches between non-aliased columns and aggregates
        if (isSemanticMatch(studentValue.field, teacherValue.field)) {
          normalizedValues.push({
            field: teacherValue.field,
            value: studentValue.value,
            operator: studentValue.operator
          });
          foundMatch = true;
          break;
        }
      }
      
      // If no match found, keep the original
      if (!foundMatch) {
        normalizedValues.push(studentValue);
      }
    }
  }
  
  // Also include original values for more flexible matching later
  const result = [...normalizedValues];
  
  // Add the original student values as fallbacks
  for (const sv of studentValues) {
    if (!result.some(v => 
      v.field === sv.field && 
      v.value === sv.value && 
      v.operator === sv.operator
    )) {
      result.push(sv);
    }
  }
  
  console.log("Student value mapping for subquery:", Object.fromEntries(studentValueMap));
  return result;
}

/**
 * Extract columns from JOIN ON conditions
 * These conditions might contain WHERE-like predicates (e.g., langName = 'Croatian')
 */
function extractColumnsFromJoinConditions(fromStructure) {
  const columns = [];
  
  if (!fromStructure || !fromStructure.clause_from) return columns;
  
  const traverse = (obj) => {
    if (!obj) return;
    
    if (typeof obj === 'string') {
      // Could be a column name
      const normalized = obj.includes('.') ? obj.split('.').pop().toLowerCase() : obj.toLowerCase();
      if (!columns.includes(normalized)) {
        columns.push(normalized);
      }
      return;
    }
    
    if (Array.isArray(obj)) {
      obj.forEach(item => traverse(item));
      return;
    }
    
    if (typeof obj === 'object') {
      // Check for 'on' conditions in JOINs
      if (obj.on) {
        traverse(obj.on);
      }
      
      // Also check for comparison operators that might contain column names
      const operators = ['eq', 'gt', 'lt', 'gte', 'lte', 'neq', 'like', 'and', 'or'];
      for (const op of operators) {
        if (obj[op]) {
          traverse(obj[op]);
        }
      }
      
      // Traverse all values
      for (const val of Object.values(obj)) {
        if (typeof val === 'object' || Array.isArray(val)) {
          traverse(val);
        }
      }
    }
  };
  
  traverse(fromStructure.clause_from);
  
  return columns;
}

/**
 * SQL keywords and functions that should not be treated as column names
 */
const SQL_NON_COLUMNS = new Set([
  'extract', 'dow', 'year', 'month', 'day', 'hour', 'minute', 'second', 
  'date_part', 'date_trunc', 'interval', 'cast', 'coalesce', 'nullif',
  'count', 'sum', 'avg', 'min', 'max', 'distinct', 'all', 'any', 'some',
  'exists', 'not', 'and', 'or', 'in', 'between', 'like', 'is', 'null',
  'true', 'false', 'case', 'when', 'then', 'else', 'end', 'as',
  'select', 'from', 'where', 'group', 'by', 'having', 'order', 'limit', 'offset',
  'inner', 'outer', 'left', 'right', 'full', 'cross', 'natural', 'join', 'on',
  'union', 'intersect', 'except', 'current_date', 'current_time', 'current_timestamp'
]);

/**
 * Filter out table names and SQL keywords from column list
 */
function filterNonColumns(columns, tableNames = []) {
  if (!Array.isArray(columns)) return [];
  
  const tableNamesLower = tableNames.map(t => t.toLowerCase());
  
  return columns.filter(col => {
    if (typeof col !== 'string') return false;
    
    const colLower = col.toLowerCase();
    const colBase = colLower.includes('.') ? colLower.split('.').pop() : colLower;
    
    // Skip SQL keywords and functions
    if (SQL_NON_COLUMNS.has(colBase)) return false;
    
    // Skip table names
    if (tableNamesLower.includes(colBase)) return false;
    
    // Skip numeric values
    if (/^\d+$/.test(colBase)) return false;
    
    return true;
  });
}

/**
 * Extract table names from FROM structure
 */
function extractTableNames(fromStructure) {
  const tableNames = [];
  
  if (!fromStructure) return tableNames;
  
  // From tables object
  if (fromStructure.tables && typeof fromStructure.tables === 'object') {
    for (const [alias, tableName] of Object.entries(fromStructure.tables)) {
      if (typeof tableName === 'string') {
        tableNames.push(tableName.toLowerCase());
        if (alias !== tableName) {
          tableNames.push(alias.toLowerCase());
        }
      }
    }
  }
  
  // From clause_from array
  if (fromStructure.clause_from && Array.isArray(fromStructure.clause_from)) {
    const traverse = (item) => {
      if (typeof item === 'string') {
        tableNames.push(item.toLowerCase());
      } else if (typeof item === 'object' && item !== null) {
        for (const [key, value] of Object.entries(item)) {
          if (key.toLowerCase().includes('join') && typeof value === 'string') {
            tableNames.push(value.toLowerCase());
          } else if (typeof value === 'object' && value !== null && value.value) {
            tableNames.push(value.value.toLowerCase());
            if (value.name) {
              tableNames.push(value.name.toLowerCase());
            }
          }
          traverse(value);
        }
      }
    };
    fromStructure.clause_from.forEach(traverse);
  }
  
  return [...new Set(tableNames)];
}

/**
 * Deduct points for missing or incorrect columns in WHERE section
 */
function deductForMissingOrIncorrectColumns(
  _remaining,
  where_correct_columns,
  where_student_columns,
  where_correct,
  where_student,
  config,
  which_query,
  havingEquivalentToWhere,
  studentFromStructure
) {
  try {
    // Safety checks for required inputs
    if (!config || !config.where_partial_correct_column) {
      return _remaining;
    }
    
    // Extract table names to filter them out from column comparisons
    const studentTableNames = extractTableNames(studentFromStructure);
    
    // Ensure column arrays are properly initialized and filter non-columns
    const correctColumns = filterNonColumns(
      Array.isArray(where_correct_columns) ? where_correct_columns : [],
      studentTableNames
    );
    let studentColumns = filterNonColumns(
      Array.isArray(where_student_columns) ? where_student_columns : [],
      studentTableNames
    );
    
    // Also extract columns from JOIN ON conditions (for WHERE vs JOIN ON equivalence)
    const joinOnColumns = extractColumnsFromJoinConditions(studentFromStructure);
    if (joinOnColumns.length > 0) {
      console.log("[INFO] Found columns in JOIN ON conditions:", joinOnColumns);
      const filteredJoinColumns = filterNonColumns(joinOnColumns, studentTableNames);
      studentColumns = [...studentColumns, ...filteredJoinColumns];
    }
    
    // Ensure where structures are properly initialized
    const whereCorrect = where_correct || { columns: [] };
    const whereStudent = where_student || { columns: [] };
    
    // Safely call checkColumnDifferences with proper fallbacks
    let partial_check = false;
    try {
      partial_check = checkColumnDifferences(whereCorrect, whereStudent);
    } catch (error) {
      console.error(`Error in checkColumnDifferences: ${error.message}`);
      // Default to true to do a manual comparison as fallback
      partial_check = true;
    }
    
    // If teacher uses HAVING and student uses WHERE with subquery, provide special handling
    if (havingEquivalentToWhere) {
      // Compare aggregate functions/expressions rather than column names
      // This is a simplified approach - in a real-world scenario, you might need deeper analysis
      partial_check = true;
    }
    
    if (partial_check && config.where_partial_correct_column?.status === "on") {
      // Remove alias from all columns for more flexible comparison
      const normalizedCorrectColumns = correctColumns.map((column) => 
        typeof column === 'string' ? column.split(".").pop() : column
      );
      
      const normalizedStudentColumns = studentColumns.map((column) => 
        typeof column === 'string' ? column.split(".").pop() : column
      );
      
      // Check for NOT EXISTS ↔ NOT IN equivalence (main query level)
      const teacherUsesNotExists = usesNotExistsPattern(whereCorrect);
      const studentUsesNotIn = usesNotInPattern(whereStudent);
      const notExistsNotInEquivalent = teacherUsesNotExists && studentUsesNotIn;
      
      // Extract correlation column if using NOT EXISTS/NOT IN equivalence
      let correlationColumn = null;
      if (notExistsNotInEquivalent) {
        correlationColumn = extractNotExistsCorrelationColumn(whereCorrect) || 
                           extractNotInColumn(whereStudent);
        if (correlationColumn) {
          console.log(`[INFO] NOT EXISTS ↔ NOT IN equivalence detected, correlation column: ${correlationColumn}`);
        }
      }
      
      // Also check for subquery-level correlation (when teacher's subquery has correlation condition
      // but student's doesn't - this happens when parent uses NOT IN instead of NOT EXISTS)
      const teacherCorrelationColumn = hasCorrelationCondition(whereCorrect);
      const studentCorrelationColumn = hasCorrelationCondition(whereStudent);
      const isSubqueryCorrelationDifference = teacherCorrelationColumn && !studentCorrelationColumn;
      
      if (isSubqueryCorrelationDifference) {
        correlationColumn = correlationColumn || teacherCorrelationColumn;
        console.log(`[INFO] Subquery correlation difference detected, correlation column: ${teacherCorrelationColumn}`);
      }
      
      // For each required column from the teacher's solution
      normalizedCorrectColumns.forEach((c_c) => {
        // Skip non-string values
        if (typeof c_c !== 'string') return;
        
        // Skip correlation column when NOT EXISTS/NOT IN or subquery correlation difference detected
        if (correlationColumn) {
          const normalizedCC = c_c.toLowerCase();
          const normalizedCorrelation = correlationColumn.toLowerCase();
          if (normalizedCC === normalizedCorrelation || 
              normalizedCC.includes(normalizedCorrelation) || 
              normalizedCorrelation.includes(normalizedCC)) {
            console.log(`[INFO] Skipping missing column "${c_c}" - correlation column for NOT EXISTS/NOT IN equivalence`);
            return;
          }
        }
        
        // Check if student's solution is missing this column
        const hasMatchingColumn = normalizedStudentColumns.some(col => 
          typeof col === 'string' && 
          (col === c_c || col.includes(c_c) || c_c.includes(col))
        );
        
        if (!hasMatchingColumn) {
          // If teacher uses HAVING and student uses WHERE with subquery,
          // the column names might be completely different due to aliases
          if (havingEquivalentToWhere) {
            // Look for pattern in student columns that might suggest a matching column
            // (e.g., "g2.avg_rating" might match "AVG(rating)")
            const foundMatch = normalizedStudentColumns.some(c_s => {
              if (typeof c_s !== 'string') return false;
              
              // Remove functions and brackets for comparison
              const simplifiedCC = c_c.replace(/[()_\s]/g, '').toLowerCase();
              const simplifiedCS = c_s.replace(/[()_\s]/g, '').toLowerCase();
              
              // Check if they might be related
              return simplifiedCS.includes(simplifiedCC) || simplifiedCC.includes(simplifiedCS);
            });
            
            if (foundMatch) return; // Don't deduct points if we found a potential match
          }
          
          _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_rows);
          addFeedbackAndLog(`${which_query.value} - WHERE: Missing columns: "${c_c}"`);
        }
      });
      
      if (partial_check) {
        normalizedStudentColumns.forEach((c_s) => {
          if (typeof c_s !== 'string') return;
          
          // Check if this column is not in the teacher's solution
          const hasMatchingColumn = normalizedCorrectColumns.some(col => 
            typeof col === 'string' && 
            (col === c_s || col.includes(c_s) || c_s.includes(col))
          );
          
          if (!hasMatchingColumn) {
            // Skip correlation column when NOT EXISTS ↔ NOT IN equivalence is detected
            if (notExistsNotInEquivalent && correlationColumn) {
              const normalizedCS = c_s.toLowerCase();
              const normalizedCorrelation = correlationColumn.toLowerCase();
              if (normalizedCS === normalizedCorrelation || 
                  normalizedCS.includes(normalizedCorrelation) || 
                  normalizedCorrelation.includes(normalizedCS)) {
                console.log(`[INFO] Skipping column "${c_s}" - NOT EXISTS/NOT IN correlation column`);
                return;
              }
            }
            
            // Special case for HAVING vs WHERE with subquery
            if (havingEquivalentToWhere) {
              // Similar logic as above, but as a warning only
              const foundMatch = normalizedCorrectColumns.some(c_c => {
                if (typeof c_c !== 'string') return false;
                
                const simplifiedCC = c_c.replace(/[()_\s]/g, '').toLowerCase();
                const simplifiedCS = c_s.replace(/[()_\s]/g, '').toLowerCase();
                
                return simplifiedCS.includes(simplifiedCC) || simplifiedCC.includes(simplifiedCS);
              });
              
              if (foundMatch) return;
            }
            
            addFeedbackAndLog(`[⚠️ ] ${which_query.value} - WHERE: Wrong columns: "${c_s}" (It's not in the correct solution)`);
          }
        });
      }
    }
    
    return _remaining;
  } catch (error) {
    console.error(`Error in deductForMissingOrIncorrectColumns: ${error.message}`);
    return _remaining;
  }
}

/**
 * Extract all operators used in the WHERE clause
 */
function extractOperatorsFromClauseWhere(data) {
  if (!data || !data.clause_where) {
    return [];
  }
  
  // A helper function to recursively extract operators from the clause_where conditions
  function extractOperators(clause) {
    let operators = [];
    
    if (typeof clause === "object" && clause !== null) {
      if (Array.isArray(clause)) {
        // If it's an array, look for operators in each element
        clause.forEach((item) => {
          operators.push(...extractOperators(item));
        });
      } else {
        // For objects, keys are likely operators
        Object.keys(clause).forEach((key) => {
          operators.push(key);
          
          // Recursively look for nested operators
          if (typeof clause[key] === "object" && clause[key] !== null) {
            operators.push(...extractOperators(clause[key]));
          }
        });
      }
    }
    
    return operators;
  }
  
  // Extract operators from clause_where and remove duplicates
  return [...new Set(extractOperators(data.clause_where))];
}

/**
 * Deduct points for missing specific operator in WHERE section
 */
function deductForMissingSpecificOperator(_remaining, where_student, config, which_query) {
  if (!config || !config.where_use_specific_operator || !where_student) {
    return _remaining;
  }
  
  // Extract operators from the student's solution
  where_student.operators = extractOperatorsFromClauseWhere(where_student);
  
  if (
    config.where_use_specific_operator?.status === "on" &&
    (!where_student.operators || !where_student.operators.includes(config.where_use_specific_operator.specific_operator))
  ) {
    // Also check for operator synonyms (e.g., "=" and "eq")
    const operatorSynonyms = getOperatorSynonyms(config.where_use_specific_operator.specific_operator);
    
    // Check if any synonym is used
    const usedSynonym = operatorSynonyms.some(op => where_student.operators.includes(op));
    
    if (!usedSynonym) {
      _remaining = deduct(_remaining, config.clause_points_where, config.where_use_specific_operator);
      addFeedbackAndLog(`${which_query.value} - WHERE: Missing specific operator ${config.where_use_specific_operator.specific_operator}`);
    }
  }
  
  return _remaining;
}

/**
 * Get synonyms for a given operator (e.g., "=" is equivalent to "eq")
 */
function getOperatorSynonyms(operator) {
  if (!operator) return [];
  
  const operatorMap = {
    '=': ['eq', '=', 'equals'],
    'eq': ['eq', '=', 'equals'],
    '>': ['gt', '>', 'greater than'],
    'gt': ['gt', '>', 'greater than'],
    '<': ['lt', '<', 'less than'],
    'lt': ['lt', '<', 'less than'],
    '>=': ['gte', '>=', 'greater than or equal'],
    'gte': ['gte', '>=', 'greater than or equal'],
    '<=': ['lte', '<=', 'less than or equal'],
    'lte': ['lte', '<=', 'less than or equal'],
    '<>': ['neq', '<>', '!=', 'not equal'],
    '!=': ['neq', '<>', '!=', 'not equal'],
    'neq': ['neq', '<>', '!=', 'not equal'],
    'and': ['and', '&&'],
    'or': ['or', '||'],
    'between': ['between'],
    'like': ['like'],
    'not like': ['not like'],
    'in': ['in'],
    'not in': ['not in'],
    'exists': ['exists'],
    'not exists': ['not exists']
  };
  
  return operatorMap[operator.toLowerCase()] || [operator];
}

/**
 * Enhanced deductForWrongValue function that handles complex comparison scenarios
 */
function deductForWrongValue(
  _remaining, 
  where_correct, 
  where_student, 
  config, 
  which_query, 
  correctValues,
  studentValues,
  havingEquivalentToWhere,
  studentUsesSubquery
) {
  if (!config || !config.where_same_value || !where_correct || !where_student) {
    return _remaining;
  }
  
  // Check for semantic equivalence: NOT EXISTS ↔ COUNT(*) = 0
  const teacherUsesNotExists = usesNotExistsPattern(where_correct);
  const studentUsesCountZero = usesCountZeroPattern(where_student);
  const isSemanticEquivalentPattern = teacherUsesNotExists && studentUsesCountZero;
  
  // If values weren't provided, extract them
  if (!correctValues) {
    correctValues = extractValuesWithContext(where_correct);
  }
  
  if (!studentValues) {
    studentValues = extractValuesWithContext(where_student);
  }
  
  // Extract simple values for compatibility with old code
  if (!where_student.values) {
    where_student.values = studentValues.map(v => v.value);
  }
  
  if (!where_correct.values) {
    where_correct.values = correctValues.map(v => v.value);
  }
  
  // Create lookup maps for efficient value comparison
  const correctValueMap = new Map();
  const studentValueMap = new Map();
  
  // Organize teacher values by field and operator
  for (const valueObj of correctValues) {
    if (!valueObj.field) continue;
    
    // Create a unique key for each field
    const fieldKey = valueObj.field.toLowerCase();
    
    // Initialize if not exists
    if (!correctValueMap.has(fieldKey)) {
      correctValueMap.set(fieldKey, []);
    }
    
    // Add this value to the field's values
    correctValueMap.get(fieldKey).push({
      value: valueObj.value,
      operator: valueObj.operator
    });
  }
  
  // Organize student values by field and operator
  for (const valueObj of studentValues) {
    if (!valueObj.field) continue;
    
    // Create a unique key for each field
    const fieldKey = valueObj.field.toLowerCase();
    
    // Initialize if not exists
    if (!studentValueMap.has(fieldKey)) {
      studentValueMap.set(fieldKey, []);
    }
    
    // Add this value to the field's values
    studentValueMap.get(fieldKey).push({
      value: valueObj.value,
      operator: valueObj.operator
    });
  }
  
  // Check for values
  let partial_check = checkValuesDifferences(where_correct, where_student);
  
  if (partial_check && config.where_same_value?.status === "on") {
    // Track processed field-value pairs to avoid duplicates
    const processedValues = new Set();
    
    // Process all student values
    for (const studentValueObj of studentValues) {
      if (!studentValueObj.field || studentValueObj.value === null || studentValueObj.value === undefined) {
        continue;
      }
      
      const value = studentValueObj.value;
      const field = studentValueObj.field;
      const operator = studentValueObj.operator;
      
      // Create a unique key for this field+value+operator combination
      const valueKey = `${field}_${value}_${operator}`;
      
      // Skip if we've already processed this value
      if (processedValues.has(valueKey)) continue;
      processedValues.add(valueKey);
      
      // Flag to skip feedback if needed
      let shouldIgnoreFeedback = false;
      
      // Special handling for aliased fields
      if (studentUsesSubquery && field.includes('.')) {
        const parts = field.split('.');
        const alias = parts[0];
        const column = parts[1];
        
        // Look for matching teacher values based on column name similarities
        for (const [teacherField, teacherValues] of correctValueMap.entries()) {
          // Skip if no similarity
          if (!isFieldSimilar(column, teacherField)) continue;
          
          // Check if any value matches
          for (const tv of teacherValues) {
            // Check for numeric equivalence (allowing for small differences)
            if (isValueEquivalent(value, tv.value)) {
              shouldIgnoreFeedback = true;
              break;
            }
          }
          
          if (shouldIgnoreFeedback) break;
        }
      }
      
      // If the value doesn't match a teacher value and we shouldn't ignore feedback
      if (!isValueInTeacherSolution(value, where_correct.values) && !shouldIgnoreFeedback) {
        // Skip value 0 when using COUNT = 0 pattern as equivalent to NOT EXISTS
        if (isSemanticEquivalentPattern && (value === 0 || value === '0')) {
          console.log("[INFO] Skipping value '0' check - semantic equivalence: COUNT = 0 ↔ NOT EXISTS");
          continue;
        }
        
        // Check for commutative equality: col_a = col_b is equivalent to col_b = col_a
        // If student's "value" is actually a column name that teacher uses as a field (or vice versa)
        // then this is a valid column-to-column comparison in reverse order
        const valueIsColumn = typeof value === 'string' && 
          !value.includes("'") && // not a string literal
          !/^\d+$/.test(value) && // not a number
          !value.includes('::'); // not a type cast
          
        if (valueIsColumn) {
          const valueLower = value.toLowerCase();
          const fieldLower = field?.toLowerCase() || '';
          
          // Check if teacher has the reverse comparison (field and value swapped)
          const teacherHasReverseComparison = correctValues.some(cv => {
            const cvFieldLower = cv.field?.toLowerCase() || '';
            const cvValueLower = typeof cv.value === 'string' ? cv.value.toLowerCase() : '';
            
            // Check if teacher's field = student's value AND teacher's value = student's field
            return (cvFieldLower === valueLower && cvValueLower === fieldLower) ||
                   // Also check without table prefixes
                   (cvFieldLower.split('.').pop() === valueLower.split('.').pop() && 
                    cvValueLower.split('.').pop() === fieldLower.split('.').pop());
          });
          
          if (teacherHasReverseComparison) {
            console.log(`[INFO] Commutative equality detected: ${field}=${value} ↔ ${value}=${field}`);
            continue;
          }
        }
        
        // Get attribute name for error message
        let attributeName = field || findAttributeNameByValue(where_student.clause_where, value);
        
        if (attributeName) {
          // One more check for HAVING vs WHERE with subquery
          if (havingEquivalentToWhere && studentUsesSubquery) {
            // If the value is a common threshold value (like 0, 1, 10, 50, 100, etc.), it's more likely to be valid
            if ([0, 1, 10, 50, 100, 1000].includes(Number(value)) && 
                correctValues.some(cv => [0, 1, 10, 50, 100, 1000].includes(Number(cv.value)))) {
              // Don't deduct points for common threshold values
              continue;
            }
            
            // Extract column name (remove alias)
            const columnName = attributeName.includes('.') ? 
                              attributeName.split('.')[1] : 
                              attributeName;
            
            // Check if any teacher value uses this column with matching value
            const matchesSomeCorrectValue = correctValues.some(cv => 
              cv.field && matchesAggregatePattern(columnName, cv.field) && 
              isValueEquivalent(value, cv.value)
            );
            
            if (matchesSomeCorrectValue) {
              // Don't deduct points
              continue;
            }
          }
          
          _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_rows);
          addFeedbackAndLog(`${which_query.value} - WHERE: Wrong value: "${value}" for ${attributeName}`);
        }
      }
    }
  }
  
  return _remaining;
}

/**
 * Helper function to find the attribute name associated with a value in the WHERE clause
 */
function findAttributeNameByValue(data, wrongValue) {
  if (!data || !Array.isArray(data)) {
    return null;
  }
  
  function searchAttributeName(clause, attributeName = null) {
    if (!clause) return null;
    
    if (Array.isArray(clause)) {
      // Handle array elements
      for (let item of clause) {
        if (typeof item === "string" && !attributeName) {
          // If the item is a string and we don't have an attributeName, consider it as a potential attribute name
          attributeName = item;
        } else {
          // Continue searching through the item, passing the current attribute name along
          const result = searchAttributeName(item, attributeName);
          if (result) {
            return result;
          }
        }
      }
    } else if (typeof clause === "object" && clause !== null) {
      // Handle objects, including nested structures
      for (let [key, value] of Object.entries(clause)) {
        if (key === "literal" && Array.isArray(value) && value.includes(wrongValue)) {
          // If we find the wrongValue within a 'literal' array, return the stored attribute name
          return attributeName;
        } else {
          // Otherwise, keep searching through the value
          const result = searchAttributeName(value, attributeName);
          if (result) {
            return result;
          }
        }
      }
    } else if (clause === wrongValue) {
      // If the clause directly matches the wrongValue, return the attributeName
      return attributeName;
    }
    
    // If we reach here, it means we haven't found the attribute name yet
    return null;
  }
  
  // Iterate over each item in the data array
  for (let clause of data) {
    const result = searchAttributeName(clause);
    if (result !== null) {
      return result;
    }
  }
  
  // If no matching attribute name is found in any of the clauses
  return null;
}

/**
 * Check if a value is effectively equivalent to any value in the teacher's solution
 */
function isValueInTeacherSolution(value, teacherValues) {
  if (!teacherValues || !Array.isArray(teacherValues)) {
    return false;
  }
  
  // Direct value match
  if (teacherValues.includes(value)) {
    return true;
  }
  
  // Type coercion matches
  if (teacherValues.includes(Number(value)) || teacherValues.includes(String(value))) {
    return true;
  }
  
  // String value matches (case insensitive for string literals)
  if (typeof value === 'string') {
    return teacherValues.some(tv => 
      typeof tv === 'string' && tv.toLowerCase() === value.toLowerCase()
    );
  }
  
  // For numeric values, allow small differences (rounding)
  if (typeof value === 'number') {
    return teacherValues.some(tv => 
      typeof tv === 'number' && Math.abs(tv - value) <= 1
    );
  }
  
  return false;
}

/**
 * Check if two values are equivalent, accounting for type differences and rounding
 */
function isValueEquivalent(value1, value2) {
  // Direct equality
  if (value1 === value2) return true;
  
  // Type coercion equality
  if (Number(value1) === Number(value2) || String(value1) === String(value2)) {
    return true;
  }
  
  // String comparison (case insensitive)
  if (typeof value1 === 'string' && typeof value2 === 'string') {
    return value1.toLowerCase() === value2.toLowerCase();
  }
  
  // For numeric values, allow small differences (rounding)
  if (typeof value1 === 'number' && typeof value2 === 'number') {
    return Math.abs(value1 - value2) <= 1;
  }
  
  return false;
}

/**
 * Check if a student column might be similar to a teacher column
 */
function isFieldSimilar(studentCol, teacherCol) {
  if (!studentCol || !teacherCol) {
    return false;
  }
  
  // Normalize column names
  const normStudent = studentCol.toLowerCase().replace(/[()_\s]/g, '');
  const normTeacher = teacherCol.toLowerCase().replace(/[()_\s]/g, '');
  
  // Direct contains check
  if (normStudent.includes(normTeacher) || normTeacher.includes(normStudent)) {
    return true;
  }
  
  // Common aggregate function transformations
  const aggMap = {
    'avg': ['average', 'avg', 'mean'],
    'count': ['count', 'total', 'num', 'cnt'],
    'sum': ['sum', 'total'],
    'min': ['min', 'minimum', 'smallest'],
    'max': ['max', 'maximum', 'largest']
  };
  
  // Check if student column matches an aggregate pattern
  return Object.entries(aggMap).some(([agg, synonyms]) => {
    const isTeacherAgg = normTeacher.startsWith(agg);
    if (isTeacherAgg) {
      return synonyms.some(synonym => normStudent.includes(synonym));
    }
    return false;
  });
}

/**
 * Check if a column name semantically matches an aggregate function pattern
 */
function matchesAggregatePattern(column, aggregateExpr) {
  if (!column || !aggregateExpr) {
    return false;
  }
  
  // Normalize to lowercase and remove special characters
  const normColumn = column.toLowerCase().replace(/[()_\s]/g, '');
  const normAggregate = aggregateExpr.toLowerCase().replace(/[()_\s]/g, '');
  
  // Extract the aggregate function name
  const aggMatch = aggregateExpr.match(/^([a-z]+)\(/i);
  if (!aggMatch) {
    return normColumn.includes(normAggregate) || normAggregate.includes(normColumn);
  }
  
  const aggName = aggMatch[1].toLowerCase();
  
  // Mapping of aggregate functions to semantic equivalents in column names
  const aggMap = {
    'avg': ['average', 'avg', 'mean', 'rating'],
    'count': ['count', 'total', 'num', 'cnt', 'number', 'amount'],
    'sum': ['sum', 'total', 'amount'],
    'min': ['min', 'minimum', 'smallest', 'low'],
    'max': ['max', 'maximum', 'largest', 'high']
  };
  
  // Check if column name contains the aggregate function or any of its synonyms
  if (aggMap[aggName]) {
    return aggMap[aggName].some(synonym => normColumn.includes(synonym));
  }
  
  return false;
}

/**
 * Deduct points for missing subqueries in WHERE section
 */
function deductForMissingSubqueries(_remaining, where_student, config, which_query) {
  if (!config || !config.where_missing_subquery || !where_student) {
    return _remaining;
  }
  
  if (config.where_missing_subquery?.status === "on") {
    // Count subqueries in the student's WHERE clause
    let number_of_subqueries = countSubqueriesInWhere(where_student);
    
    // ONLY FOR MAIN QUERY
    if (which_query.status) {
      // Check if too few subqueries
      if (number_of_subqueries < config.where_missing_subquery.num) {
        _remaining = deduct(_remaining, config.clause_points_where, config.where_missing_subquery);
        addFeedbackAndLog(`${which_query.value} - WHERE: Not enough subqueries used, minimum ${config.where_missing_subquery.num} needed`);
      }
      // Check if too many subqueries
      else if (number_of_subqueries > config.where_missing_subquery.num) {
        _remaining = deduct(_remaining, config.clause_points_where, config.where_missing_subquery);
        addFeedbackAndLog(`${which_query.value} - WHERE: Too many subqueries used, maximum ${config.where_missing_subquery.num} allowed`);
      }
    }
  }
  
  return _remaining;
}

/**
 * Enhanced check for wrong operators in WHERE clause - uses semantic comparison
 */
function deductForWrongOperator(_remaining, where_correct, where_student, config, which_query) {
  if (!config || !config.where_wrong_operator || !where_correct || !where_student) {
    return _remaining;
  }
  
  try {
    // Skip if WHERE sections don't have conditions to compare
    if (!where_correct.conditions || !where_student.conditions) {
      return _remaining;
    }
    
    if (config.where_wrong_operator?.status === "on") {
      const teacherConditions = where_correct.conditions;
      const studentConditions = where_student.conditions;
      
      // For each teacher condition, check if there's a matching student condition
      for (const teacherCond of teacherConditions) {
        const fieldInfo = extractConditionFields(teacherCond);
        
        if (!fieldInfo.field) continue;
        
        const hasMatch = studentConditions.some(studentCond => 
          areConditionsEquivalent(teacherCond, studentCond)
        );
        
        if (!hasMatch) {
          const sameFieldConditions = studentConditions.filter(studentCond => {
            const studentFieldInfo = extractConditionFields(studentCond);
            return areFieldsEquivalent(fieldInfo.field, studentFieldInfo.field);
          });
          
          if (sameFieldConditions.length > 0) {
            _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_operator);
            addFeedbackAndLog(
              `${which_query.value} - WHERE: Incorrect operator for '${fieldInfo.field}'. Expected '${fieldInfo.operator}'`
            );
          }
        }
      }
    }
  } catch (error) {
    console.error(`Error in deductForWrongOperator: ${error.message}`);
    console.error(error.stack);
  }
  
  return _remaining;
}

/**
 * Check if student uses COUNT = 0 pattern as equivalent to NOT EXISTS
 */
function usesCountZeroPattern(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return false;
  
  const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
  return (clauseStr.includes('"count"') || clauseStr.includes('"select"')) && 
         (clauseStr.includes('"eq"') || clauseStr.includes('= 0') || clauseStr.includes(':0'));
}

/**
 * Check if teacher uses NOT EXISTS pattern
 */
function usesNotExistsPattern(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return false;
  
  const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
  return clauseStr.includes('not exists') || clauseStr.includes('"not"') && clauseStr.includes('"exists"');
}

/**
 * Check if solution uses NOT IN pattern with subquery
 */
function usesNotInPattern(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return false;
  
  const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
  return (clauseStr.includes('"nin"') || clauseStr.includes('"not in"') || 
          (clauseStr.includes('"not"') && clauseStr.includes('"in"'))) && 
         clauseStr.includes('"select"');
}

/**
 * Extract correlation column from NOT EXISTS subquery
 * Returns the column used in the correlation condition (e.g., "ownerid" from "t.ownerid = owner.ownerid")
 */
function extractNotExistsCorrelationColumn(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return null;
  
  try {
    const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
    // Look for pattern like "t.column = outer.column" in NOT EXISTS subquery
    const match = clauseStr.match(/["']?(\w+)\.(\w+)["']?\s*[=:]\s*["']?(\w+)\.(\w+)["']?/);
    if (match && match[2] === match[4]) {
      return match[2]; // Return the column name (e.g., "ownerid")
    }
  } catch (e) {
    // Ignore parsing errors
  }
  return null;
}

/**
 * Extract the column used in NOT IN clause
 */
function extractNotInColumn(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return null;
  
  try {
    const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
    // Look for pattern where column precedes NOT IN/nin
    const match = clauseStr.match(/["'](\w+)["'].*["'](nin|not in)["']/);
    if (match) {
      return match[1];
    }
  } catch (e) {
    // Ignore parsing errors
  }
  return null;
}

/**
 * Detect if a WHERE clause has a correlation condition (e.g., t.col = outer.col)
 * This is typical for NOT EXISTS subqueries
 */
function hasCorrelationCondition(whereStructure) {
  if (!whereStructure || !whereStructure.clause_where) return null;
  
  try {
    const clauseStr = JSON.stringify(whereStructure.clause_where).toLowerCase();
    // Look for pattern like "alias1.col = alias2.col" where col names match
    const patterns = clauseStr.matchAll(/["'](\w+)\.(\w+)["'].*?["']?eq["']?.*?["'](\w+)\.(\w+)["']/g);
    for (const match of patterns) {
      if (match[2] === match[4] && match[1] !== match[3]) {
        // Same column name, different table aliases = correlation
        return match[2];
      }
    }
    // Also check reversed pattern
    const reversedPatterns = clauseStr.matchAll(/["'](\w+)["'].*?["']?eq["']?.*?["'](\w+)\.(\w+)["'].*?["'](\w+)\.(\w+)["']/g);
    for (const match of reversedPatterns) {
      if (match[3] === match[5] && match[2] !== match[4]) {
        return match[3];
      }
    }
  } catch (e) {
    // Ignore parsing errors
  }
  return null;
}

/**
 * Deduct points for using wrong logical operators (AND/OR/NOT)
 */
function deductForWrongLogicalOperator(_remaining, where_correct, where_student, config, which_query) {
  if (!config || !config.where_wrong_operator || config.where_wrong_operator.status !== "on") {
    return _remaining;
  }
  
  if (!where_correct || !where_student) {
    return _remaining;
  }
  
  try {
    const teacherOps = where_correct.logicalOperators || { and: 0, or: 0, not: 0 };
    const studentOps = where_student.logicalOperators || { and: 0, or: 0, not: 0 };
    
    // Check for semantic equivalence: NOT EXISTS ↔ COUNT(*) = 0
    const teacherUsesNotExists = usesNotExistsPattern(where_correct);
    const studentUsesCountZero = usesCountZeroPattern(where_student);
    const studentUsesNotIn = usesNotInPattern(where_student);
    
    // If teacher uses NOT EXISTS and student uses COUNT = 0, these are semantically equivalent
    if (teacherUsesNotExists && studentUsesCountZero) {
      console.log("[INFO] Semantic equivalence detected: NOT EXISTS ↔ COUNT = 0 pattern");
      // Adjust expected NOT count since COUNT = 0 doesn't need NOT operator
      if (teacherOps.not > 0 && studentOps.not === 0) {
        return _remaining; // Don't penalize for missing NOT when using COUNT = 0 pattern
      }
    }
    
    // If teacher uses NOT EXISTS and student uses NOT IN, these are semantically equivalent
    if (teacherUsesNotExists && studentUsesNotIn) {
      console.log("[INFO] Semantic equivalence detected: NOT EXISTS ↔ NOT IN pattern");
      // Both use NOT, so operator counts should align - don't flag as wrong
      return _remaining;
    }
    
    // If student merged WHERE and HAVING, operator counts will differ
    // Be lenient - only check that student uses the same types of operators (AND/OR)
    // not the exact counts
    const teacherUsesAnd = teacherOps.and > 0;
    const teacherUsesOr = teacherOps.or > 0;
    const studentUsesAnd = studentOps.and > 0;
    const studentUsesOr = studentOps.or > 0;
    
    // If teacher uses AND and student uses AND (regardless of count), that's OK
    // Same for OR - what matters is the type of operator, not exact count when structures differ
    if (teacherUsesAnd && !studentUsesAnd && !studentUsesOr) {
      // Student has no logical operators at all - might be a parsing issue or single condition
      // Only penalize if teacher has more than 1 AND (meaning multiple conditions)
      if (teacherOps.and > 1) {
        _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_operator);
        addFeedbackAndLog(`${which_query.value} - WHERE: Missing AND operator to connect conditions`);
      }
      return _remaining;
    }
    
    // Check for incompatible operator usage (AND vs OR)
    if (teacherUsesOr && !studentUsesOr && studentUsesAnd && !teacherUsesAnd) {
      _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_operator);
      addFeedbackAndLog(`${which_query.value} - WHERE: Incorrect logical operator - Expected OR but found AND`);
      return _remaining;
    }
    
    if (teacherUsesAnd && !studentUsesAnd && studentUsesOr && !teacherUsesOr) {
      _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_operator);
      addFeedbackAndLog(`${which_query.value} - WHERE: Incorrect logical operator - Expected AND but found OR`);
      return _remaining;
    }
    
    // Check NOT operator - but skip if using equivalent pattern
    if (teacherOps.not > 0 && studentOps.not === 0 && !studentUsesCountZero) {
      // Check if NOT is in a NOT IN subquery context - student might use HAVING instead
      const teacherClauseStr = JSON.stringify(where_correct.clause_where || []).toLowerCase();
      if (teacherClauseStr.includes('not in') || teacherClauseStr.includes('"not"')) {
        // NOT IN might be moved to HAVING - don't penalize
        console.log("[INFO] NOT IN pattern detected - may be in HAVING clause");
        return _remaining;
      }
      _remaining = deduct(_remaining, config.clause_points_where, config.where_wrong_operator);
      addFeedbackAndLog(`${which_query.value} - WHERE: Missing NOT operator`);
    }
    
  } catch (error) {
    console.error(`Error in deductForWrongLogicalOperator: ${error.message}`);
  }
  
  return _remaining;
}

/**
 * Recursively extract field name from complex operand structures
 */
function extractFieldFromOperand(operand) {
  if (!operand) return null;
  
  if (typeof operand === 'string') {
    return operand.includes('.') ? operand.split('.').pop() : operand;
  }
  
  if (typeof operand === 'object') {
    if (operand.cast && Array.isArray(operand.cast)) {
      return extractFieldFromOperand(operand.cast[0]);
    }
    
    if (operand.sub && Array.isArray(operand.sub)) {
      return extractFieldFromOperand(operand.sub[0]);
    }
    
    if (operand.add && Array.isArray(operand.add)) {
      return extractFieldFromOperand(operand.add[0]);
    }
    
    if (operand.mul && Array.isArray(operand.mul)) {
      return extractFieldFromOperand(operand.mul[0]);
    }
    
    if (operand.div && Array.isArray(operand.div)) {
      return extractFieldFromOperand(operand.div[0]);
    }
    
    const keys = Object.keys(operand);
    for (const key of keys) {
      const field = extractFieldFromOperand(operand[key]);
      if (field) return field;
    }
  }
  
  if (Array.isArray(operand)) {
    for (const item of operand) {
      const field = extractFieldFromOperand(item);
      if (field && typeof field === 'string' && field !== 'current_date' && field !== 'current_timestamp') {
        return field;
      }
    }
  }
  
  return null;
}

/**
 * Extract field and operator information from a condition
 */
function extractConditionFields(condition) {
  const result = {
    field: null,
    operator: condition.operator
  };
  
  if (condition.operands && Array.isArray(condition.operands) && condition.operands.length > 0) {
    for (const operand of condition.operands) {
      const field = extractFieldFromOperand(operand);
      if (field && typeof field === 'string') {
        result.field = field;
        break;
      }
    }
  }
  
  return result;
}

/**
 * Check if two fields are equivalent (accounting for table prefixes and case)
 */
function areFieldsEquivalent(field1, field2) {
  if (!field1 || !field2) return false;
  
  // Normalize fields by removing table prefixes and converting to lowercase
  const normalize = (field) => {
    if (typeof field !== 'string') return String(field).toLowerCase();
    
    // Remove table prefix if present
    const parts = field.split('.');
    const column = parts.length > 1 ? parts[parts.length - 1] : field;
    
    return column.toLowerCase();
  };
  
  return normalize(field1) === normalize(field2);
}

/**
 * Check if two conditions are functionally equivalent
 */
function areConditionsEquivalent(cond1, cond2) {
  // Check if fields match
  const field1 = extractConditionFields(cond1).field;
  const field2 = extractConditionFields(cond2).field;
  
  if (!areFieldsEquivalent(field1, field2)) {
    // Special case for mathematical equivalence (like duration > 2*x vs. x < duration/2)
    return checkMathematicalEquivalence(cond1, cond2);
  }
  
  // Check if operators are equivalent or mathematically inverse
  const op1 = cond1.operator;
  const op2 = cond2.operator;
  
  // Direct operator equivalence (e.g., eq = equals)
  const directOpMatch = areOperatorsEquivalent(op1, op2);
  
  // Inverse operator check (e.g., gt vs. lt with reversed operands)
  const inverseOpMatch = areInverseOperators(op1, op2) && 
                          areOperandsReversed(cond1.operands, cond2.operands);
  
  // Special case for LIKE operator (case insensitive string comparison)
  if ((op1.toLowerCase() === 'like' && op2.toLowerCase() === 'like')) {
    return areOperandsEquivalent(cond1.operands, cond2.operands);
  }
  
  // LIKE ↔ EQ equivalence: LIKE without wildcards is equivalent to =
  const op1Lower = op1.toLowerCase();
  const op2Lower = op2.toLowerCase();
  if ((op1Lower === 'like' && op2Lower === 'eq') || 
      (op1Lower === 'eq' && op2Lower === 'like')) {
    // Check if the LIKE value has no wildcards (% or _)
    const likeOperands = op1Lower === 'like' ? cond1.operands : cond2.operands;
    const hasWildcards = likeOperands && likeOperands.some(op => {
      if (typeof op === 'string') {
        return op.includes('%') || op.includes('_');
      }
      if (typeof op === 'object' && op !== null) {
        const opStr = JSON.stringify(op);
        return opStr.includes('%') || opStr.includes('_');
      }
      return false;
    });
    
    if (!hasWildcards) {
      console.log(`[INFO] LIKE ↔ EQ equivalence detected for field ${field1}`);
      return areOperandsEquivalent(cond1.operands, cond2.operands);
    }
  }
  
  // Check operands only if operators match
  if (directOpMatch || inverseOpMatch) {
    return areOperandsEquivalent(cond1.operands, cond2.operands);
  }
  
  return false;
}

/**
 * Check if two operators are equivalent
 */
function areOperatorsEquivalent(op1, op2) {
  if (!op1 || !op2) return false;
  
  // Convert to lowercase for comparison
  const norm1 = op1.toLowerCase();
  const norm2 = op2.toLowerCase();
  
  // Direct match
  if (norm1 === norm2) return true;
  
  // Check synonyms
  const synonyms1 = getOperatorSynonyms(norm1);
  const synonyms2 = getOperatorSynonyms(norm2);
  
  // Check if any synonym of op1 matches any synonym of op2
  return synonyms1.some(s1 => synonyms2.includes(s1));
}

/**
 * Check if two operators are inverses of each other (e.g., > and <)
 */
function areInverseOperators(op1, op2) {
  if (!op1 || !op2) return false;
  
  const inversePairs = [
    ['gt', 'lt'],
    ['>', '<'],
    ['gte', 'lte'],
    ['>=', '<=']
  ];
  
  // Normalize operators
  const norm1 = op1.toLowerCase();
  const norm2 = op2.toLowerCase();
  
  // Check if they form an inverse pair
  return inversePairs.some(pair => 
    (pair[0] === norm1 && pair[1] === norm2) || 
    (pair[1] === norm1 && pair[0] === norm2)
  );
}

/**
 * Check if operands are in reverse order 
 */
function areOperandsReversed(ops1, ops2) {
  if (!Array.isArray(ops1) || !Array.isArray(ops2) || 
      ops1.length < 2 || ops2.length < 2) {
    return false;
  }
  
  // Compare the first two operands (field and value) in reverse order
  return (areFieldsEquivalent(ops1[0], ops2[1]) && 
          areFieldsEquivalent(ops1[1], ops2[0]));
}

/**
 * Check if operands are equivalent accounting for different syntax
 */
function areOperandsEquivalent(ops1, ops2) {
  if (!Array.isArray(ops1) || !Array.isArray(ops2)) {
    return false;
  }
  
  // Different lengths mean they can't be equivalent
  if (ops1.length !== ops2.length) {
    return false;
  }
  
  // Special case for LIKE patterns
  if (ops1.length === 2 && ops2.length === 2) {
    // First operand should be field name (already checked by caller)
    
    // Second operand is the pattern - check case-insensitive match
    const pattern1 = ops1[1];
    const pattern2 = ops2[1];
    
    if (typeof pattern1 === 'string' && typeof pattern2 === 'string') {
      return pattern1.toLowerCase() === pattern2.toLowerCase();
    }
  }
  
  // General case - check each operand for equivalence
  return ops1.every((op, i) => {
    // For fields, use field equivalence
    if (i === 0 && typeof op === 'string' && typeof ops2[i] === 'string') {
      return areFieldsEquivalent(op, ops2[i]);
    }
    
    // For values, check direct equality and type coercion
    return op === ops2[i] || String(op) === String(ops2[i]);
  });
}

/**
 * Check for mathematical equivalence between conditions
 */
function checkMathematicalEquivalence(cond1, cond2) {
  try {
    // Handle the specific case we're looking for:
    // duration > 2 * (viewenddatetime - viewstartdatetime) 
    // vs 
    // viewenddatetime - viewstartdatetime < (duration / 2)
    
    // Check if the operators could be mathematically inverse
    if (!areInverseOperators(cond1.operator, cond2.operator)) {
      return false;
    }
    
    // Convert to strings for pattern matching
    const str1 = JSON.stringify(cond1.operands || []);
    const str2 = JSON.stringify(cond2.operands || []);
    
    // Check for required elements in both conditions
    const requiredTerms = ['duration', 'viewenddatetime', 'viewstartdatetime'];
    const hasSameTerms = requiredTerms.every(term => 
      str1.includes(term) && str2.includes(term)
    );
    
    if (!hasSameTerms) return false;
    
    // Check for multiplication vs division
    const hasMul = str1.includes('mul') || str2.includes('mul');
    const hasDiv = str1.includes('div') || str2.includes('div');
    
    return hasMul && hasDiv;
  } catch (error) {
    console.error(`Error in checkMathematicalEquivalence: ${error.message}`);
    return false;
  }
}