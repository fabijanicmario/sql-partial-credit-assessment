import pkg from 'node-sql-parser';
const { Parser } = pkg;
const parser = new Parser();
import { spawn } from 'child_process';

function deduct(currentPercentage, sectionPercentage, setting) {
    const p = setting.deduct;
    const pointsToDeduct = parseFloat(sectionPercentage * (p / 100));
    currentPercentage -= pointsToDeduct;
    if (currentPercentage < 0) {
        currentPercentage = 0.0;
    }
    return currentPercentage;
}

function prepareQueryForWhere(query, primaryKey) {
    try {
        query = prepareQueryForParsing(query);
        const fullParsedTree = parser.astify(query);
        const qo = {
            select: [primaryKey],
            from: fullParsedTree.from,
            orderby: [{ column: primaryKey, order: 'ASC' }]
        };
        
        if (fullParsedTree.limit !== null) {
            qo.limit = fullParsedTree.limit;
        }
        if (fullParsedTree.where !== null) {
            qo.where = fullParsedTree.where;
        }
        

        return Object.assign({}, fullParsedTree, qo);
    } catch (err) {
        console.log(err);
        console.error('Unable to parse WHERE clause.', err);
        return '';
    }
}

function sorter(item) {
    console.log(item);
    if (typeof item === 'string') {
        return item;
    }
    if ('name' in item) {
        return item.name;
    }
    if ('value' in item) {
        return item.value;
    }
}

// Function to compare columns
function compareColumns(col, columns) {
    // Strip prefixes
    if (col.includes('.')) {
        col = col.split('.', 1)[1];
    }

    // Checks for SELECT DISTINCT
    if (Array.isArray(columns) && columns.length > 0 && typeof columns[0] === 'object' && 'distinct' in columns[0]) {
        let distinctColumns = {};
        columns[0].distinct.forEach(distinct_c => {
            if (distinct_c.value.includes('.')) {
                distinct_c.value = distinct_c.value.split('.', 1)[1];
            }
            distinctColumns[distinct_c.value.toLowerCase()] = '';
        });
        columns = distinctColumns;
    }

    for (let c of columns) {
        // if column name is not string, continue
        if (typeof c !== 'string') {
            console.trace("Column is not a string");
            continue;
        }

        // logic if columns is an array
        if (Array.isArray(columns)) {
            if (c.includes('.')) {
                c = c.split('.', 1)[1];
            }
            if (c.toLowerCase() === col.toLowerCase()) {
                return true;
            } else {
                continue;
            }
        }

        // logic if columns is an object
        let columnsCopy = { ...columns };
        c = c.toLowerCase();
        let originalC = c;
        if (c.includes('.')) {
            c = c.split('.', 1)[1];
        }
        if (originalC in columnsCopy) {
            columnsCopy[c] = columnsCopy[originalC];
            delete columnsCopy[originalC];
        }
        if (typeof columnsCopy[c] === 'string' && columnsCopy[c].includes('.')) {
            columnsCopy[c] = columnsCopy[c].split('.')[1].toLowerCase();
        }
        if (col === c || col === columnsCopy[c]) {
            return true;
        }
    }
    return false;
}

// Function to count subqueries in WHERE clause
function whereCountSubqueries(clause) {
    let numberOfSubqueries = 0;

    for (let predicates of Object.values(clause)) {
        for (let predicate of predicates) {
            if (typeof predicate === 'object') {
                try {
                    predicate = Object.values(predicate).filter(value => Array.isArray(value))[0];
                    if(typeof predicate[1] == 'object') {
                        if ('select' in predicate[1]) {
                            numberOfSubqueries++;
                            if ('where' in predicate[1]) {
                                numberOfSubqueries += whereCountSubqueries(predicate[1].where);
                            }
                        } else if ('in' in predicate[1]) {
                            for (let part of predicate[1].in) {
                                if (typeof part === 'object') {
                                    if ('select' in part) {
                                        numberOfSubqueries++;
                                        if ('where' in part) {
                                            numberOfSubqueries += whereCountSubqueries(part.where);
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (err) {
                    console.warn("Unknown subquery condition.", err);
                    continue;
                }
            }
        }
    }
    return numberOfSubqueries;
}

// Function to count subqueries in SELECT statement
function selectCountSubqueries(select) {
    let numberOfSubqueries = 0;
    if (typeof select === 'object') {
        if ('value' in select && typeof select.value === 'object') {
            if ('select' in select.value) {
                numberOfSubqueries++;
                numberOfSubqueries += selectCountSubqueries(select.value.select);
            }
        }
    }
    return numberOfSubqueries;
}

function prepareQueryForHaving(query) {
    try {
        query = prepareQueryForParsing(query);
        const fullParsedTree = parser.astify(query);
        const qo = {
            select: fullParsedTree.columns,
            from: fullParsedTree.from
        };

        if (fullParsedTree.where !== null) {
            qo.where = fullParsedTree.where;
        }
        if (fullParsedTree.groupby !== null) {
            qo.groupby = fullParsedTree.groupby;
        }
        if (fullParsedTree.having !== null) {
            qo.having = fullParsedTree.having;
        }

        const orderOfSelects = fullParsedTree.columns.map((_, idx) => ({
            column: (idx + 1).toString(),
            order: 'asc'
        }));
        qo.orderby = orderOfSelects;

        return parser.sqlify(qo);
    } catch (err) {
        console.trace('HAVING section: Unable to parse query.', err);
        return '';
    }
}

function listwrap(value) {
    if (value === null) {
        return [];
    } else if (Array.isArray(value)) {
        return value;
    } else {
        return [value];
    }
}

function prepareQueryForParsing(query) {
    query = query.replace(/as '.+'/gi, '');
    query = query.replace(/\/\*.+\*\//gi, '');
    query = query.replace(/\+.+'.+'.+\+/gi, ',');
    query = query.replace(/as \[.+\]/gi, '');
    query = query.replace(/select all/gi, 'select');
    query = query.trim();
    return query;
}

function getTaskCodesOfConfigurationJson(configs) {
    const taskCodes = configs.map(config => config.task_code);
    return taskCodes;
}

function guessPrimaryKeyFromQuery(query) {
    const tableNameMatch = (query.from[0].table) ? query.from[0].table : null;
    if (!tableNameMatch) return null;

    const fullQuery = parser.sqlify(query);
    const tableName = tableNameMatch;
    const possiblePrimaryKeyNames = [`id`, `ID`, `${tableName}ID`, `${tableName}_ID`];

    const selectMatch = fullQuery.match(/SELECT (.+?) FROM/i);
    if (!selectMatch) return null;

    const selectedFields = selectMatch[1].split(',').map(field => field.trim());

    let primaryKey = null;
    possiblePrimaryKeyNames.forEach(key => {
        selectedFields.forEach(field => {
            if (field.includes(key)) {
                primaryKey = field.replaceAll("`", "").trim();
            }
        });
    });

    return primaryKey || null;
}

function callServiceFunction(funcName, args) {
    return new Promise((resolve, reject) => {
      // Prepare the input JSON
      const inputJSON = JSON.stringify({ function: funcName, args });
  
      console.log(inputJSON);

      // Spawn the Python process
      const pythonProcess = spawn('python3', ['src/service/Utils.py', inputJSON]);
  
      let result = '';
      pythonProcess.stdout.on('data', (data) => {
        result += data.toString();
      });
  
      pythonProcess.stderr.on('data', (data) => {
        console.error(`stderr: ${data}`);
        reject(data.toString());
      });
  
      pythonProcess.on('close', (code) => {
        if (code !== 0) {
          reject(`Python script exited with code ${code}`);
          return;
        }
        try {
          const output = JSON.parse(result);
          if (output.error) {
            reject(output.error);
          } else {
            resolve(output.result);
          }
        } catch (e) {
          reject(e.message);
        }
      });
    });
  }

  function callServiceClassMethod(className, constructorArgs, methodName, methodArgs) {
    return new Promise((resolve, reject) => {
      const inputJSON = JSON.stringify({
        class: className,
        constructor_args: constructorArgs,
        method: methodName,
        method_args: methodArgs,
      });
  
      const pythonProcess = spawn('python3', ['src/service/'+className+'.py', inputJSON]);
  
      let result = '';
      pythonProcess.stdout.on('data', (data) => {
        result += data.toString();
      });
  
      pythonProcess.stderr.on('data', (data) => {
        console.error(`stderr: ${data}`);
        reject(data.toString());
      });
  
      pythonProcess.on('close', (code) => {
        if (code !== 0) {
          reject(`Python script exited with code ${code}`);
          return;
        }
        try {
          const output = JSON.parse(result);
          if (output.error) {
            reject(output.error);
          } else {
            resolve(output.result);
          }
        } catch (e) {
          reject(e.message);
        }
      });
    });
  }

export { callServiceFunction, callServiceClassMethod, deduct, prepareQueryForWhere, listwrap, sorter, compareColumns, whereCountSubqueries, selectCountSubqueries, prepareQueryForHaving, prepareQueryForParsing, getTaskCodesOfConfigurationJson, guessPrimaryKeyFromQuery }