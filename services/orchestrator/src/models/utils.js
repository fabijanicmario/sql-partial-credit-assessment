/**
 * Normalizes column references by adding table aliases.
 * @param {Object} tables - A mapping of table aliases to actual table names.
 * @param {Array} columnList - List of columns to normalize.
 * @returns {Array} Normalized list of columns with table aliases.
 */
const normalize = (tables, columnList) => {
  let normalizedColumns = [];
  columnList.forEach(column => {
    // Skip non-string column entries
    if (typeof column !== "string") return;

    const parts = column.split(".");

    if (parts.length === 1) {
      // Single-part column name; add table alias if only one table in FROM clause
      if (Object.keys(tables).length === 1) {
        normalizedColumns.push(`${Object.values(tables)[0]}.${column}`);
      } else {
        console.warn("[⚠️] Column has no alias, but FROM contains several tables.");
      }
    } else if (parts.length === 2) {
      // Two-part column name; add corresponding table alias
      normalizedColumns.push(`${tables[parts[0]]}.${parts[1]}`);
    } else {
      console.error("[❌] Too many dots in column reference.");
    }
  });
  return normalizedColumns;
};

/**
 * Compares if two arrays are equal.
 * @param {Array} a - First array.
 * @param {Array} b - Second array.
 * @returns {boolean} True if arrays are equal, else false.
 */
const arraysEqual = (a, b) => {
  return a.length === b.length && a.every((value, index) => value === b[index]);
};

/**
 * Compares a column against a list or object of columns.
 * @param {string} col - Column to compare.
 * @param {Array|Object} columns - List or object of columns to compare against.
 * @returns {boolean} True if column is found, else false.
 */
const compareColumns = (col, columns) => {
  // Simplify column name by removing table alias if present
  col = col.includes(".") ? col.split(".")[1] : col;

  // Handle SELECT DISTINCT case
  if (Array.isArray(columns) && columns[0] && typeof columns[0] === "object" && columns[0].distinct) {
    const distinctColumns = columns[0].distinct.reduce((acc, distinctColumn) => {
      const columnName = distinctColumn.value.includes(".") ? distinctColumn.value.split(".")[1] : distinctColumn.value;
      acc[columnName.toLowerCase()] = true;
      return acc;
    }, {});
    columns = distinctColumns;
  }

  // Compare column against list or object of columns
  return Object.keys(columns).some(c => {
    const cleanedColumn = c.includes(".") ? c.split(".")[1].toLowerCase().trim() : c.toLowerCase().trim();
    return cleanedColumn === col.toLowerCase().trim();
  });
};

/**
 * Recursively counts the number of subqueries in a SELECT statement.
 * @param {Object} select - SQL SELECT statement object.
 * @returns {number} Number of subqueries.
 */
const selectCountSubqueries = (select) => {
  if (typeof select !== 'object' || select === null) return 0;
  let count = 0;

  if (select.value && typeof select.value === 'object' && select.value.select) {
    count += 1 + selectCountSubqueries(select.value.select);
  }
  return count;
};

/**
 * Deducts a percentage based on a specific setting.
 * @param {number} currentPercentage - Current percentage value.
 * @param {number} sectionPercentage - Section's percentage.
 * @param {Object} setting - Settings object containing deduction percentage.
 * @returns {number} Updated percentage after deduction.
 */
const deduct = (currentPercentage, sectionPercentage, setting) => {
  const deductionPercentage = setting.deduct / 100;
  const deductionAmount = sectionPercentage * deductionPercentage;
  return Math.max(0, currentPercentage - deductionAmount);
};

/**
 * Counts the number of subqueries within a WHERE clause.
 * @param {Object} clause - WHERE clause object.
 * @returns {number} Number of subqueries.
 */
const whereCountSubqueries = (clause) => {
  let count = 0;

  Object.values(clause).forEach(predicates => {
    predicates.forEach(predicate => {
      if (typeof predicate === 'object') {
        try {
          const values = Object.values(predicate).find(value => Array.isArray(value));
          if (values && typeof values[1] === 'object') {
            if (values[1].select) {
              count += 1 + whereCountSubqueries(values[1].where || {});
            }
            if (values[1].in) {
              values[1].in.forEach(part => {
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
};

// Exporting all the functions
export { normalize, arraysEqual, compareColumns, selectCountSubqueries, deduct, whereCountSubqueries };
