// General utility functions used in the grading system

/**
 * Normalizes column references by adding table aliases.
 * @param {Object} tables - A mapping of table aliases to actual table names.
 * @param {Array} columns - List of columns to normalize.
 * @returns {Array} Normalized list of columns with table aliases.
 */
export function normalize(tables, columns) {
  let normalizedColumns = [];

  columns.forEach((column) => {
    // Skip non-string column entries
    if (typeof column !== "string") return;

    const parts = column.split(".");

    if (parts.length === 1) {
      // Single-part column name; add table alias if only one table in FROM clause
      if (Object.keys(tables).length === 1) {
        normalizedColumns.push(`${Object.values(tables)[0]}.${column}`);
      } else {
        console.warn("[⚠️] Column has no alias, but FROM contains several tables. I will use original column name.");
        normalizedColumns.push(column);
      }
    } else if (parts.length === 2) {
      // Two-part column name; ensure the alias exists in tables
      if (tables[parts[0]]) {
        normalizedColumns.push(`${tables[parts[0]]}.${parts[1]}`);
      } else {
        console.error(`[⚠️] Alias '${parts[0]}' not found in table mappings. I will use original column name.`);
        normalizedColumns.push(column);
      }
    } else {
      console.error("[❌] Too many dots in column reference.");
    }
  });
  return normalizedColumns;
}

/**
 * Normalizes column references by adding table aliases.
 * @param {Object} tables - A mapping of table aliases to actual table names.
 * @param {Array} columns - List of columns to normalize.
 * @returns {Array} Normalized list of columns with table aliases.
 */
export function normalizeStudent(correctSolutionColumns, columns) {
  let aliasMap = correctSolutionColumns.reduce((map, fullColumn) => {
    const [alias, columnName] = fullColumn.split(".");
    map[columnName] = fullColumn; // Map the column name to its full representation
    return map;
  }, {});

  let normalizedColumns = columns.map(column => {
    // Skip non-string column entries
    if (typeof column !== "string") return column;

    // Attempt to extract an alias and column name
    const parts = column.split(".");
    const columnName = parts[parts.length - 1]; // Get the column name (could be with or without alias)

    // If the column name exists in the map, use the full alias from correctSolutionColumns
    if (aliasMap[columnName]) {
      return aliasMap[columnName];
    } else {
      // If no direct match, return the column as is (or handle differently if needed)
      return column;
    }
  });

  return normalizedColumns;
}

/**
 * Compares if two arrays are equal.
 * @param {Array} arrA - First array.
 * @param {Array} arrB - Second array.
 * @returns {boolean} True if arrays are equal, else false.
 */
export function arraysEqual(arrA, arrB) {
  return arrA.length === arrB.length && arrA.every((value, index) => value === arrB[index]);
}

/**
 * Compares a column against a list or object of columns.
 * @param {string} col - Column to compare.
 * @param {Array|Object} columns - List or object of columns to compare against.
 * @returns {boolean} True if column is found, else false.
 */
export function compareColumns(col, columns) {
  // Simplify the input column by removing the table alias, if present, and converting to lowercase
  const simplifiedInputCol = col.includes(".") ? col.split(".")[1].toLowerCase() : col.toLowerCase();

  // Handle cases directly if the column name matches any key in the columns object (ignoring values)
  if (columns.hasOwnProperty(simplifiedInputCol)) {
    return true;
  }

  // Convert the columns object to an array of simplified column names (keys and values), removing aliases
  const simplifiedColumnNames = Object.entries(columns).flatMap(([key, value]) => {
    // For keys, remove table alias if present and convert to lowercase
    const simplifiedKey = key.includes(".") ? key.split(".")[1].toLowerCase() : key.toLowerCase();

    // Handle complex value structures separately
    if (typeof value === 'object' && value !== null) {
      return Object.values(value).flatMap(val => {
        // For SQL function arrays, extract string elements, remove alias, and lowercase
        if (Array.isArray(val)) {
          return val.filter(innerVal => typeof innerVal === 'string')
                     .map(innerVal => innerVal.includes(".") ? innerVal.split(".")[1].toLowerCase() : innerVal.toLowerCase());
        }
        return [];
      });
    }

    // For simple string values, remove table alias if present and convert to lowercase
    const simplifiedValue = typeof value === 'string' && value.includes(".") ? value.split(".")[1].toLowerCase() : value.toLowerCase();
    return [simplifiedKey, simplifiedValue];
  });

  // Check if the simplified input column matches any of the simplified column names
  return simplifiedColumnNames.includes(simplifiedInputCol);
}

/**
 * Recursively counts the number of subqueries in a SELECT statement.
 * @param {Object} select - SQL SELECT statement object.
 * @returns {number} Number of subqueries.
 */
export function selectCountSubqueries(select) {
  if (typeof select !== "object" || select === null) return 0;
  let count = 0;

  if (select.value && typeof select.value === "object" && select.value.select) {
    count += 1 + selectCountSubqueries(select.value.select);
  }
  return count;
}

/**
 * Counts the number of subqueries within a WHERE clause.
 * @param {Object} clause - WHERE clause object.
 * @returns {number} Number of subqueries.
 */
export function whereCountSubqueries(clause) {
  let count = 0;

  Object.values(clause).forEach((predicates) => {
    predicates.forEach((predicate) => {
      if (typeof predicate === "object") {
        try {
          const values = Object.values(predicate).find((value) => Array.isArray(value));
          if (values && typeof values[1] === "object") {
            if (values[1].select) {
              count += 1 + whereCountSubqueries(values[1].where || {});
            }
            if (values[1].in) {
              values[1].in.forEach((part) => {
                if (part.select) {
                  count += 1 + whereCountSubqueries(part.where || {});
                }
              });
            }
          }
        } catch (err) {
          console.error("[❌ Error parsing subquery.", err);
        }
      }
    });
  });
  return count;
}

// Normalize a clause structure for comparison
function normalizeClauseForComparison(clause) {
  if (!clause) return null;
  
  if (Array.isArray(clause)) {
    return clause.map(item => normalizeClauseForComparison(item)).sort((a, b) => {
      return JSON.stringify(a).localeCompare(JSON.stringify(b));
    });
  }
  
  if (typeof clause === 'object' && clause !== null) {
    const normalized = {};
    const keys = Object.keys(clause).sort();
    
    for (const key of keys) {
      const lowerKey = key.toLowerCase();
      
      if (lowerKey === 'and' || lowerKey === 'or') {
        normalized[lowerKey] = normalizeClauseForComparison(clause[key]);
      } else if (lowerKey === 'mul' || lowerKey === 'add' || lowerKey === 'sub' || lowerKey === 'div') {
        const operands = normalizeClauseForComparison(clause[key]);
        if (Array.isArray(operands) && operands.length === 2) {
          normalized[lowerKey] = operands.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        } else {
          normalized[lowerKey] = operands;
        }
      } else {
        normalized[key] = normalizeClauseForComparison(clause[key]);
      }
    }
    
    return normalized;
  }
  
  if (typeof clause === 'string') {
    return clause.toLowerCase();
  }
  
  return clause;
}

// Check if two objects are equal
function deepCompare(obj1, obj2) {
  return JSON.stringify(obj1) !== JSON.stringify(obj2);
}

// Smart comparison for HAVING/WHERE clauses
function smartClauseCompare(clause1, clause2) {
  const normalized1 = normalizeClauseForComparison(clause1);
  const normalized2 = normalizeClauseForComparison(clause2);
  
  return JSON.stringify(normalized1) !== JSON.stringify(normalized2);
}

// Check for differences in WHERE columns
export function checkColumnDifferences(where_correct, where_student) {
  const useSmartComparison = where_correct.clause_having !== undefined || where_student.clause_having !== undefined;
  
  let clauseWhereDiff;
  if (useSmartComparison) {
    const correctClause = where_correct.clause_having || where_correct.clause_where;
    const studentClause = where_student.clause_having || where_student.clause_where;
    clauseWhereDiff = smartClauseCompare(correctClause, studentClause);
  } else {
    clauseWhereDiff = deepCompare(where_correct.clause_where, where_student.clause_where);
  }

  const correctColumnsLower = (where_correct.columns || []).map(c => typeof c === 'string' ? c.toLowerCase() : c);
  const studentColumnsLower = (where_student.columns || []).map(c => typeof c === 'string' ? c.toLowerCase() : c);
  let columnsDiff = studentColumnsLower.some((element) => !correctColumnsLower.includes(element));

  let operatorsDiff = where_correct.operators?.length !== where_student.operators?.length;

  return clauseWhereDiff || columnsDiff || operatorsDiff;
}

export function checkValuesDifferences(where_correct, where_student) {
  const correctValues = (where_correct.values || []).map(v => 
    typeof v === 'string' ? v.toLowerCase() : v
  ).sort();
  const studentValues = (where_student.values || []).map(v => 
    typeof v === 'string' ? v.toLowerCase() : v
  ).sort();
  
  let valuesDiff = studentValues.some((element) => !correctValues.includes(element));
  let lengthDiff = correctValues.length !== studentValues.length;

  return valuesDiff || lengthDiff;
}

// Count the number of joins in a FROM clause
export function countJoinsInFrom(from_student) {
  let num_of_joins_in_from = 0;
  for (let value of from_student.clause_from) {
    if (typeof value === "object") {
      let joins_in_from = Object.entries(value)
        .filter(([key]) => key.toLowerCase().includes("join"))
        .map(([key, val]) => val);
      num_of_joins_in_from += joins_in_from.length;
    }
  }
  return num_of_joins_in_from;
}

// Count the number of subqueries in WHERE clause
export function countSubqueriesInWhere(where_student) {
  let number_of_subqueries = 0;
  if (where_student.parsed) {
    where_student.clause_where.forEach((where_clause) => {
      number_of_subqueries += whereCountSubqueries(where_clause);
    });
  }
  return number_of_subqueries;
}

// Count the number of subqueries in HAVING clause
export function countSubqueriesInHaving(having_student) {
  let number_of_subqueries = 0;
  if (having_student.parsed) {
    having_student.clause_having.forEach((where_clause) => {
      number_of_subqueries += whereCountSubqueries(where_clause);
    });
  }
  return number_of_subqueries;
}

// Count the number of subqueries in SELECT clause
// export function detectSubqueries(queryJson) {
//   const sections = ["FROM", "WHERE", "HAVING", "GROUPBY", "SELECT", "ORDERBY"];
//   let subqueries = {};

//   // Helper function to recursively search for subqueries
//   function findSubqueries(obj, parentKey) {
//     if (obj !== null && typeof obj === "object") {
//       Object.entries(obj).forEach(([key, value]) => {
//         // Check for a subquery structure
//         if (key === "select" && typeof value === "object" && parentKey !== "columns") {
//           subqueries[parentKey] = subqueries[parentKey] || { count: 0, subqueries: [] };
//           subqueries[parentKey].subqueries.push(value);
//           subqueries[parentKey].count++;
//         } else {
//           findSubqueries(value, parentKey);
//         }
//       });
//     }
//   }

//   // Iterate over each section and find subqueries
//   sections.forEach((section) => {
//     const sectionKey = section.toLowerCase();
//     if (queryJson[sectionKey]) {
//       findSubqueries(queryJson[sectionKey], sectionKey);
//     }
//   });

//   return subqueries;
// }

export function removeObjectWithSelect(obj) {
  // Handle arrays: filter out elements recursively, and remove those with "select".
  if (Array.isArray(obj)) {
      return obj.reduce((acc, item) => {
          const processedItem = removeObjectWithSelect(item);
          if (processedItem !== null) acc.push(processedItem);
          return acc;
      }, []);
  }
  // Handle objects: build a new object without keys leading to "select".
  else if (typeof obj === 'object' && obj !== null) {
      const keysWithSelect = new Set();
      for (const [key, value] of Object.entries(obj)) {
          if (typeof value === 'object' && value !== null) {
              const result = removeObjectWithSelect(value);
              if (result === null) {
                  keysWithSelect.add(key);
              } else {
                  obj[key] = result;
              }
          }
      }
      if ('select' in obj) {
          return null;
      }
      // Build and return a new object excluding keys that lead to "select".
      return Object.keys(obj).reduce((acc, key) => {
          if (!keysWithSelect.has(key)) {
              acc[key] = obj[key];
          }
          return acc;
      }, {});
  }
  // Return the object if it's neither an array nor an object, or if it's null.
  return obj;
}