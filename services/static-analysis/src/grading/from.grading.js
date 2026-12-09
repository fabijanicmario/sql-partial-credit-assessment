// Import necessary utility functions
import { countJoinsInFrom } from "../utils/analysis.utils.js";
import { deduct, addFeedbackAndLog } from "../utils/grading.utils.js";

/**
 * Grade the FROM section of the SQL query
 */
export function gradeFromSection(_remaining, teacher_solution, student_solution, config, which_query) {
  try {
    let from_correct = teacher_solution.from;
    console.log("FROM CLAUSES:");
    console.log("Teacher's FROM:", JSON.stringify(from_correct));
    
    if (!student_solution.from) {
      console.log("Student's FROM: undefined");
      if (config.from_each_missing_table?.status === "on" && from_correct && from_correct.tables) {
        for (const [alias, tableName] of Object.entries(from_correct.tables)) {
          if (typeof tableName === 'string') {
            _remaining = deduct(_remaining, config.clause_points_from, config.from_each_missing_table);
            addFeedbackAndLog(`${which_query.value} - FROM: Missing table ${tableName}`);
          }
        }
      }
      console.log(`[✅] FROM: Section finished grading (student has no FROM clause)`);
      return { from_section: { from_correct, from_student: null }, remaining: _remaining };
    }
    
    let from_student = student_solution.from;
    console.log("Student's FROM:", JSON.stringify(from_student));
    
    const processedFromData = preprocessFromStructures(from_correct, from_student);
    from_correct.processed = processedFromData.teacher;
    from_student.processed = processedFromData.student;
    
    _remaining = deductForMissingTables(_remaining, from_correct, from_student, config, which_query);
    _remaining = deductForIncorrectJoins(_remaining, from_correct, from_student, config, which_query);
    _remaining = deductForExcessJoins(_remaining, from_correct, from_student, config, which_query);
    _remaining = deductForIncorrectJoinTypes(_remaining, from_correct, from_student, config, which_query);
    
    console.log(`[✅] FROM: Section finished grading`);
    return { from_section: { from_correct, from_student }, remaining: _remaining };
  } catch (error) {
    console.error(`[❌] Error in FROM section grading: ${error.message}`);
    console.error(error.stack);
    return { from_section: { from_correct: teacher_solution.from, from_student: student_solution.from }, remaining: _remaining };
  }
}

/**
 * Preprocess the FROM structures for teacher and student solutions
 */
function preprocessFromStructures(teacherFrom, studentFrom) {
  const defaultProcessed = {
    tables: [],
    naturalJoinGroup: new Set(),
    joins: [],
    predicates: [],
    joinStructure: { relationships: [] }
  };
  
  const teacherProcessed = teacherFrom 
    ? {
        tables: extractTables(teacherFrom),
        naturalJoinGroup: extractNaturalJoinGroup(teacherFrom),
        joins: extractJoins(teacherFrom),
        predicates: normalizePredicates(teacherFrom.predicates || []),
        joinStructure: buildJoinStructure(teacherFrom)
      }
    : { ...defaultProcessed };
    
  const studentProcessed = studentFrom 
    ? {
        tables: extractTables(studentFrom),
        naturalJoinGroup: extractNaturalJoinGroup(studentFrom),
        joins: extractJoins(studentFrom),
        predicates: normalizePredicates(studentFrom.predicates || []),
        joinStructure: buildJoinStructure(studentFrom)
      }
    : { ...defaultProcessed };
    
  return {
    teacher: teacherProcessed,
    student: studentProcessed
  };
}

/**
 * Extract all tables from a FROM section
 */
function extractTables(fromSection) {
  if (!fromSection || !fromSection.tables) return [];
  const tables = [];
  Object.entries(fromSection.tables).forEach(([alias, tableName]) => {
    if (typeof tableName === 'string') {
      tables.push({
        name: tableName.toLowerCase(),
        alias: alias.toLowerCase(),
        originalName: tableName,
        originalAlias: alias
      });
    }
  });
  return tables;
}

/**
 * Extract tables that are part of natural join groups
 */
function extractNaturalJoinGroup(fromSection) {
  const naturalJoinTables = new Set();
  if (!fromSection || !fromSection.clause_from || !Array.isArray(fromSection.clause_from)) {
    return naturalJoinTables;
  }
  
  const hasNaturalJoins = fromSection.clause_from.some(item => 
    typeof item === 'object' && item !== null &&
    Object.keys(item).some(key => key.toLowerCase().includes('natural'))
  );
  
  if (hasNaturalJoins && fromSection.clause_from.length > 0) {
    const firstItem = fromSection.clause_from[0];
    if (typeof firstItem === 'string') {
      naturalJoinTables.add(firstItem.toLowerCase());
    } else if (typeof firstItem === 'object' && firstItem !== null) {
      const firstValue = Object.values(firstItem)[0];
      if (typeof firstValue === 'string') {
        naturalJoinTables.add(firstValue.toLowerCase());
      } else if (typeof firstValue === 'object' && firstValue !== null && firstValue.value) {
        naturalJoinTables.add(firstValue.value.toLowerCase());
      }
    }
  }
  
  for (let i = 0; i < fromSection.clause_from.length; i++) {
    const item = fromSection.clause_from[i];
    if (typeof item !== 'object' || item === null) continue;
    
    Object.entries(item).forEach(([key, value]) => {
      if (key.toLowerCase().includes('natural')) {
        if (typeof value === 'string') {
          naturalJoinTables.add(value.toLowerCase());
        } else if (typeof value === 'object' && value !== null) {
          if (value.value) {
            naturalJoinTables.add(value.value.toLowerCase());
          }
          for (const [nestedKey, nestedValue] of Object.entries(value)) {
            if (typeof nestedValue === 'string' && nestedKey !== 'name') {
              naturalJoinTables.add(nestedValue.toLowerCase());
            }
          }
        }
      }
    });
    
    if (i < fromSection.clause_from.length - 1 && Object.keys(item).some(k => k.toLowerCase().includes('natural'))) {
      const nextItem = fromSection.clause_from[i + 1];
      if (typeof nextItem === 'string') {
        naturalJoinTables.add(nextItem.toLowerCase());
      } else if (typeof nextItem === 'object' && nextItem !== null) {
        if (!Object.keys(nextItem).some(k => k.toLowerCase().includes('natural'))) {
          const nextValue = Object.values(nextItem)[0];
          if (typeof nextValue === 'string') {
            naturalJoinTables.add(nextValue.toLowerCase());
          } else if (typeof nextValue === 'object' && nextValue !== null && nextValue.value) {
            naturalJoinTables.add(nextValue.value.toLowerCase());
          }
        }
      }
    }
  }
  
  if (fromSection.tables && typeof fromSection.tables === 'object') {
    for (const [alias, tableName] of Object.entries(fromSection.tables)) {
      if (typeof tableName === 'string' && 
          fromSection.clause_from.some((item, idx) => 
            idx > 0 && typeof item === 'object' && item !== null && 
            Object.keys(item).some(key => key.toLowerCase().includes('natural'))
          )) {
        naturalJoinTables.add(tableName.toLowerCase());
      }
    }
  }
  
  return naturalJoinTables;
}

/**
 * Extract and normalize all joins from a FROM section
 */
function extractJoins(fromSection) {
  const joins = [];
  if (!fromSection) return joins;
  
  if (fromSection.clause_from && Array.isArray(fromSection.clause_from) && fromSection.clause_from.length > 1) {
    let baseTable = null;
    if (typeof fromSection.clause_from[0] === 'string') {
      baseTable = fromSection.clause_from[0];
    } else if (typeof fromSection.clause_from[0] === 'object' && fromSection.clause_from[0] !== null) {
      const firstValue = Object.values(fromSection.clause_from[0])[0];
      if (typeof firstValue === 'string') {
        baseTable = firstValue;
      }
    }
    
    for (let i = 1; i < fromSection.clause_from.length; i++) {
      const joinClause = fromSection.clause_from[i];
      if (typeof joinClause !== 'object' || joinClause === null) continue;
      
      let joinInfo = {
        source: baseTable,
        target: null,
        type: null,
        conditions: null,
        isNatural: false
      };
      
      Object.entries(joinClause).forEach(([key, value]) => {
        if (key.toLowerCase().includes('join')) {
          joinInfo.type = key;
          joinInfo.isNatural = key.toLowerCase().includes('natural');
          if (typeof value === 'string') {
            joinInfo.target = value;
          } else if (value && typeof value === 'object' && value !== null) {
            joinInfo.target = value.value;
            joinInfo.targetAlias = value.name;
          }
        } else if (key === 'on') {
          joinInfo.conditions = value;
        }
      });
      
      if (joinInfo.source && joinInfo.target) {
        joins.push(joinInfo);
      }
      
      // Update the base table for the next join clause
      baseTable = joinInfo.target;
    }
  }
  
  if (fromSection.predicates && Array.isArray(fromSection.predicates)) {
    fromSection.predicates.forEach(predicate => {
      if (!predicate) return;
      
      const joinInfo = {
        source: predicate.table_from,
        target: predicate.table_to,
        sourceColumn: predicate.column_from,
        targetColumn: predicate.column_to,
        type: predicate.join_type_original || 'join',
        isNatural: predicate.join_type_original?.toLowerCase().includes('natural') || false
      };
      
      if (joinInfo.source && joinInfo.target) {
        joins.push(joinInfo);
      }
    });
  }
  
  return joins;
}

/**
 * Normalize predicates for consistent comparison
 */
function normalizePredicates(predicates) {
  if (!predicates || !Array.isArray(predicates)) return [];
  
  return predicates.map(predicate => {
    if (!predicate) return null;
    
    const normalized = { ...predicate };
    if (normalized.join_type) {
      normalized.join_type = normalizeJoinType(normalized.join_type);
    }
    if (normalized.table_from) {
      normalized.table_from = normalized.table_from.toLowerCase();
    }
    if (normalized.table_to) {
      normalized.table_to = normalized.table_to.toLowerCase();
    }
    if (normalized.column_from) {
      normalized.column_from = extractColumnName(normalized.column_from);
    }
    if (normalized.column_to) {
      normalized.column_to = extractColumnName(normalized.column_to);
    }
    
    return normalized;
  }).filter(Boolean);
}

/**
 * Extract the column name without table prefix
 */
function extractColumnName(fullColumnName) {
  if (typeof fullColumnName !== 'string') return fullColumnName;
  const parts = fullColumnName.split('.');
  return parts.length > 1 ? parts[1].toLowerCase() : fullColumnName.toLowerCase();
}

/**
 * Helper to extract a table name from a clause item
 */
function extractTableName(item) {
  if (typeof item === 'string') {
    return item;
  } else if (typeof item === 'object' && item !== null) {
    const value = Object.values(item)[0];
    if (typeof value === 'string') {
      return value;
    } else if (typeof value === 'object' && value !== null && value.value) {
      return value.value;
    }
  }
  return null;
}

/**
 * Build a structured representation of the join relationships.
 * This version updates the base table after each join.
 */
function buildJoinStructure(fromSection) {
  if (!fromSection) return { relationships: [] };
  
  const structure = {
    naturalJoinTables: new Set(),
    relationships: []
  };
  
  const naturalJoinTables = extractNaturalJoinGroup(fromSection);
  structure.naturalJoinTables = naturalJoinTables;
  
  let baseTable = null;
  if (fromSection.clause_from && Array.isArray(fromSection.clause_from) && fromSection.clause_from.length > 0) {
    baseTable = extractTableName(fromSection.clause_from[0]);
  }
  
  for (let i = 1; i < fromSection.clause_from.length; i++) {
    const joinClause = fromSection.clause_from[i];
    if (typeof joinClause !== 'object' || joinClause === null) continue;
    
    let joinType = null;
    let targetTable = null;
    let targetAlias = null;
    let onClause = null;
    
    for (const [key, value] of Object.entries(joinClause)) {
      if (key === 'on') {
        onClause = value;
      } else if (key.toLowerCase().includes('join')) {
        joinType = key;
        if (typeof value === 'string') {
          targetTable = value;
        } else if (value && typeof value === 'object') {
          targetTable = value.value;
          targetAlias = value.name;
        }
      }
    }
    
    if (!joinType || !targetTable) continue;
    
    structure.relationships.push({
      sourceTable: baseTable,
      targetTable: targetTable,
      targetAlias: targetAlias,
      joinType: joinType,
      onClause: onClause,
      isNatural: joinType.toLowerCase().includes('natural'),
      inNaturalJoinGroup: naturalJoinTables.has((baseTable || '').toLowerCase()) ||
                          naturalJoinTables.has((targetTable || '').toLowerCase())
    });
    
    if (onClause) {
      try {
        const { sourceColumn, targetColumn } = extractColumnsFromOnClause(onClause);
        structure.relationships[structure.relationships.length - 1].sourceColumn = sourceColumn;
        structure.relationships[structure.relationships.length - 1].targetColumn = targetColumn;
      } catch (error) {
        console.warn(`Error extracting columns from ON clause: ${error.message}`);
      }
    }
    
    baseTable = targetTable;
  }
  
  return structure;
}

/**
 * Extract source and target columns from an ON clause
 */
function extractColumnsFromOnClause(onClause) {
  let sourceColumn = null;
  let targetColumn = null;
  
  try {
    if (!onClause) return { sourceColumn, targetColumn };
    
    if (onClause.eq && Array.isArray(onClause.eq) && onClause.eq.length >= 2) {
      sourceColumn = onClause.eq[0];
      targetColumn = onClause.eq[1];
      return { sourceColumn, targetColumn };
    }
    
    if (onClause.and && Array.isArray(onClause.and)) {
      for (const condition of onClause.and) {
        if (condition && condition.eq && Array.isArray(condition.eq) && condition.eq.length >= 2) {
          sourceColumn = condition.eq[0];
          targetColumn = condition.eq[1];
          return { sourceColumn, targetColumn };
        }
      }
    }
    
    for (const [key, value] of Object.entries(onClause)) {
      if (Array.isArray(value) && value.length >= 2) {
        sourceColumn = value[0];
        targetColumn = value[1];
        break;
      }
    }
    
    return { sourceColumn, targetColumn };
  } catch (error) {
    console.warn(`Error in extractColumnsFromOnClause: ${error.message}`);
    return { sourceColumn, targetColumn };
  }
}

/**
 * Extract column names from an ON clause
 * @param {Object} onClause The ON clause to extract columns from
 * @param {boolean} isSource Whether to get the source column (true) or target column (false)
 * @returns {string|null} The extracted column name
 */
function extractColumnFromOnClause(onClause, isSource) {
  try {
    if (!onClause) return null;

    // Check for equality condition
    if (onClause.eq && Array.isArray(onClause.eq) && onClause.eq.length >= 2) {
      return isSource ? onClause.eq[0] : onClause.eq[1];
    }
    
    // Check for AND conditions
    if (onClause.and && Array.isArray(onClause.and)) {
      for (const condition of onClause.and) {
        if (condition && condition.eq && Array.isArray(condition.eq) && condition.eq.length >= 2) {
          return isSource ? condition.eq[0] : condition.eq[1];
        }
      }
    }
    
    // Generic check for any condition with array operands
    for (const [key, value] of Object.entries(onClause)) {
      if (Array.isArray(value) && value.length >= 2) {
        return isSource ? value[0] : value[1];
      }
    }
    
    return null;
  } catch (error) {
    console.warn(`Error extracting column from ON clause: ${error.message}`);
    return null;
  }
}

/**
 * Normalize join type to a standard format
 */
function normalizeJoinType(joinType) {
  if (!joinType) return 'inner';
  
  const type = String(joinType).toLowerCase();
  if (type.includes('natural')) return 'natural';
  if (type.includes('inner') || type === 'join') return 'inner';
  if (type.includes('left')) return 'left';
  if (type.includes('right')) return 'right';
  if (type.includes('full')) return 'full';
  if (type.includes('cross')) return 'cross';
  
  return 'inner';
}

/**
 * Get a normalized key for a join that's consistent regardless of table order
 */
function getNormalizedJoinKey(join) {
  if (!join || (!join.sourceTable && !join.source) || (!join.targetTable && !join.target)) {
    return '';
  }
  
  // Extract source and target table names
  const sourceTable = join.sourceTable || join.source;
  const targetTable = join.targetTable || join.target;
  
  // Extract column names if available
  const sourceColumn = join.sourceColumn || (join.onClause ? extractColumnFromOnClause(join.onClause, true) : null);
  const targetColumn = join.targetColumn || (join.onClause ? extractColumnFromOnClause(join.onClause, false) : null);
  
  // Normalize table names
  const table1 = typeof sourceTable === 'string' ? sourceTable.toLowerCase() : 
                (sourceTable && sourceTable.name ? sourceTable.name.toLowerCase() : '');
  const table2 = typeof targetTable === 'string' ? targetTable.toLowerCase() : 
                (targetTable && targetTable.name ? targetTable.name.toLowerCase() : '');
  
  // Sort tables for consistent key regardless of join direction
  const tables = [table1, table2].sort();
  
  // If we have column information, include that in the key (also sorted)
  let columnKey = '';
  if (sourceColumn && targetColumn) {
    const columns = [
      typeof sourceColumn === 'string' ? sourceColumn.toLowerCase() : '',
      typeof targetColumn === 'string' ? targetColumn.toLowerCase() : ''
    ].sort();
    columnKey = `_${columns[0]}_${columns[1]}`;
  }
  
  return `${tables[0]}_${tables[1]}${columnKey}`;
}

/**
 * Build a join graph representation for more flexible comparison
 */
function buildJoinGraph(fromSection) {
  const graph = {
    tables: new Set(),
    connections: new Map(),  // Map of tableName -> Set of connected tables
    joinDetails: new Map()   // Map of "table1_table2" -> join details
  };
  
  if (!fromSection || !fromSection.processed) return graph;
  
  // Add all tables
  for (const table of fromSection.processed.tables) {
    const tableName = table.name.toLowerCase();
    graph.tables.add(tableName);
    if (!graph.connections.has(tableName)) {
      graph.connections.set(tableName, new Set());
    }
  }
  
  // Add all joins
  for (const join of fromSection.processed.joins) {
    if (!join.source || !join.target) continue;
    
    const sourceTable = typeof join.source === 'string' ? join.source.toLowerCase() : 
                       (join.source.name ? join.source.name.toLowerCase() : '');
    const targetTable = typeof join.target === 'string' ? join.target.toLowerCase() : 
                       (join.target.name ? join.target.name.toLowerCase() : '');
    
    if (!sourceTable || !targetTable) continue;
    
    // Add connection in both directions (undirected graph)
    if (!graph.connections.has(sourceTable)) {
      graph.connections.set(sourceTable, new Set());
    }
    if (!graph.connections.has(targetTable)) {
      graph.connections.set(targetTable, new Set());
    }
    
    graph.connections.get(sourceTable).add(targetTable);
    graph.connections.get(targetTable).add(sourceTable);
    
    // Store join details using normalized key
    const joinKey = getNormalizedJoinKey(join);
    if (joinKey) {
      graph.joinDetails.set(joinKey, join);
    }
  }
  
  return graph;
}

/**
 * Check if two tables are connected via any path in the graph (BFS)
 */
function isConnectedViaPath(sourceTable, targetTable, graph) {
  if (!graph.connections.has(sourceTable)) return false;
  
  const visited = new Set();
  const queue = [sourceTable];
  visited.add(sourceTable);
  
  while (queue.length > 0) {
    const current = queue.shift();
    
    if (current === targetTable) {
      return true;
    }
    
    const neighbors = graph.connections.get(current);
    if (neighbors) {
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
  }
  
  return false;
}

/**
 * Compare join graphs instead of sequential join lists
 */
function compareJoinGraphs(teacherGraph, studentGraph, teacherFrom, studentFrom) {
  const result = {
    allTablesPresent: true,
    allTablesConnected: true,
    missingTables: [],
    incorrectJoins: []
  };
  
  // Check if all teacher tables are in student graph
  for (const teacherTable of teacherGraph.tables) {
    if (!studentGraph.tables.has(teacherTable)) {
      result.allTablesPresent = false;
      result.missingTables.push(teacherTable);
    }
  }
  
  // If missing tables, return early
  if (!result.allTablesPresent) {
    return result;
  }
  
  // Check if both solutions use NATURAL JOINs extensively
  const teacherNaturalJoins = teacherFrom.processed?.naturalJoinGroup || new Set();
  const studentNaturalJoins = studentFrom.processed?.naturalJoinGroup || new Set();
  
  // If both solutions have all tables in natural join groups, consider them equivalent
  const teacherAllNatural = Array.from(teacherGraph.tables).every(t => teacherNaturalJoins.has(t));
  const studentAllNatural = Array.from(studentGraph.tables).every(t => studentNaturalJoins.has(t));
  
  if (teacherAllNatural && studentAllNatural) {
    // Both use NATURAL JOIN for all tables - semantically equivalent regardless of order
    return result;
  }
  
  // Check if all tables that should be connected are connected
  for (const [teacherTable, connectedTables] of teacherGraph.connections.entries()) {
    // Skip if table isn't in student graph (already reported as missing)
    if (!studentGraph.connections.has(teacherTable)) continue;
    
    const studentConnections = studentGraph.connections.get(teacherTable);
    
    for (const connectedTable of connectedTables) {
      // Check if this connection exists in student graph (direct or transitive)
      const isDirectlyConnected = studentConnections.has(connectedTable);
      const isTransitivelyConnected = isConnectedViaPath(teacherTable, connectedTable, studentGraph);
      
      if (!isDirectlyConnected && !isTransitivelyConnected) {
        result.allTablesConnected = false;
        result.incorrectJoins.push({
          type: 'missing_connection',
          source: teacherTable,
          target: connectedTable
        });
      } else if (isDirectlyConnected) {
        // Connection exists directly, check join type and conditions
        const teacherJoinKey = Array.from(teacherGraph.joinDetails.keys()).find(key => 
          key.includes(teacherTable) && key.includes(connectedTable)
        );
        
        const studentJoinKey = Array.from(studentGraph.joinDetails.keys()).find(key => 
          key.includes(teacherTable) && key.includes(connectedTable)
        );
        
        if (teacherJoinKey && studentJoinKey) {
          const teacherJoin = teacherGraph.joinDetails.get(teacherJoinKey);
          const studentJoin = studentGraph.joinDetails.get(studentJoinKey);
          
          // Compare join types
          const joinTypesMatch = areJoinTypesEquivalent(
            teacherJoin.type, studentJoin.type, 
            teacherJoin.source, teacherJoin.target,
            studentJoin.source, studentJoin.target
          );
          
          if (!joinTypesMatch) {
            result.incorrectJoins.push({
              type: 'wrong_join_type',
              source: teacherTable,
              target: connectedTable,
              teacherType: teacherJoin.type,
              studentType: studentJoin.type
            });
          }
          
          // For explicit joins, compare ON clauses
          if (teacherJoin.conditions && studentJoin.conditions && !teacherJoin.isNatural && !studentJoin.isNatural) {
            const onClausesMatch = areOnClausesEquivalent(teacherJoin.conditions, studentJoin.conditions);
            
            if (!onClausesMatch) {
              result.incorrectJoins.push({
                type: 'wrong_on_clause',
                source: teacherTable,
                target: connectedTable
              });
            }
          }
        }
      }
      // else: transitively connected is acceptable (e.g., NATURAL JOIN creates transitive connections)
    }
  }
  
  return result;
}

/**
 * Improved function to check if two join types are equivalent
 */
function areJoinTypesEquivalent(type1, type2, sourceTable1, targetTable1, sourceTable2, targetTable2) {
  if (!type1 || !type2) return false;
  
  const normalizeType = (type) => {
    if (!type) return 'inner';
    const typeStr = String(type).toLowerCase();
    const typeMap = {
      'inner': ['inner', 'join', 'inner join'],
      'left': ['left', 'left outer', 'left join', 'left outer join'],
      'right': ['right', 'right outer', 'right join', 'right outer join'],
      'full': ['full', 'full outer', 'full join', 'full outer join'],
      'natural': ['natural', 'natural join'],
      'cross': ['cross', 'cross join']
    };
    
    for (const [normalizedType, synonyms] of Object.entries(typeMap)) {
      if (synonyms.includes(typeStr)) {
        return normalizedType;
      }
    }
    
    for (const [normalizedType, synonyms] of Object.entries(typeMap)) {
      if (synonyms.some(synonym => typeStr.includes(synonym))) {
        return normalizedType;
      }
    }
    
    return 'inner';
  };
  
  const normalized1 = normalizeType(type1);
  const normalized2 = normalizeType(type2);
  
  // If both are natural joins, they're equivalent
  if (normalized1 === 'natural' && normalized2 === 'natural') {
    return true;
  }
  
  // If one is natural and one is explicit, we'll need column-level comparison elsewhere
  if (normalized1 === 'natural' || normalized2 === 'natural') {
    // For now, accept natural join as potentially equivalent to inner join
    if (normalized1 === 'inner' || normalized2 === 'inner') {
      return true;
    }
  }
  
  // Handle inverted join directions (LEFT A→B is same as RIGHT B→A)
  if ((normalized1 === 'left' && normalized2 === 'right') || 
      (normalized1 === 'right' && normalized2 === 'left')) {
    // Check if the table order is also inverted
    const normSource1 = typeof sourceTable1 === 'string' ? sourceTable1.toLowerCase() : '';
    const normTarget1 = typeof targetTable1 === 'string' ? targetTable1.toLowerCase() : '';
    const normSource2 = typeof sourceTable2 === 'string' ? sourceTable2.toLowerCase() : '';
    const normTarget2 = typeof targetTable2 === 'string' ? targetTable2.toLowerCase() : '';
    
    // If tables are swapped, joins are equivalent
    if ((normSource1 === normTarget2 && normTarget1 === normSource2) ||
        (normSource1.includes(normTarget2) && normTarget1.includes(normSource2)) ||
        (normTarget2.includes(normSource1) && normSource2.includes(normTarget1))) {
      return true;
    }
  }
  
  // Default case: types must match exactly
  return normalized1 === normalized2;
}

/**
 * Check if two ON clauses are functionally equivalent
 */
function areOnClausesEquivalent(onClause1, onClause2) {
  try {
    if (!onClause1 || !onClause2) return false;
    
    // Direct JSON equality check
    if (JSON.stringify(onClause1) === JSON.stringify(onClause2)) {
      return true;
    }
    
    // Extract column names from both ON clauses
    const { sourceColumn: sc1, targetColumn: tc1 } = extractColumnsFromOnClause(onClause1);
    const { sourceColumn: sc2, targetColumn: tc2 } = extractColumnsFromOnClause(onClause2);
    
    // If we extracted valid columns from both ON clauses
    if (sc1 && tc1 && sc2 && tc2) {
      // Compare column names after normalizing
      const cols1 = [normalizeColumnName(sc1), normalizeColumnName(tc1)].sort();
      const cols2 = [normalizeColumnName(sc2), normalizeColumnName(tc2)].sort();
      
      // If the column sets match, ON clauses are equivalent
      if (cols1[0] === cols2[0] && cols1[1] === cols2[1]) {
        return true;
      }
      
      // Check just the column names without table prefixes
      const colNames1 = [extractColNameWithoutTable(sc1), extractColNameWithoutTable(tc1)].sort();
      const colNames2 = [extractColNameWithoutTable(sc2), extractColNameWithoutTable(tc2)].sort();
      
      if (colNames1[0] === colNames2[0] && colNames1[1] === colNames2[1]) {
        return true;
      }
    }
    
    // Check for equality conditions
    if (onClause1.eq && onClause2.eq) {
      return areEqualityConditionsEquivalent(onClause1.eq, onClause2.eq);
    }
    
    // For complex ON clauses or mathematical conditions
    if (hasMathematicalEquivalence(onClause1, onClause2)) {
      return true;
    }
    
    // Check for inverted comparisons
    if (areInverseComparisons(onClause1, onClause2)) {
      return true;
    }
    
    // Handle multiple AND conditions
    if (onClause1.and && onClause2.and) {
      if (onClause1.and.length > 1 && onClause2.and.length < onClause1.and.length) {
        return false;
      }
      return onClause1.and.every(cond1 => 
        cond1 && onClause2.and.some(cond2 => cond2 && areConditionsEquivalent(cond1, cond2))
      );
    }
    
    return false;
  } catch (error) {
    console.warn(`Error comparing ON clauses: ${error.message}`);
    return false;
  }
}

/**
 * Normalize a column name for consistent comparison
 */
function normalizeColumnName(columnName) {
  if (!columnName || typeof columnName !== 'string') return '';
  return columnName.toLowerCase();
}

/**
 * Extract the column name without table prefix
 */
function extractColNameWithoutTable(fullColumnName) {
  if (!fullColumnName || typeof fullColumnName !== 'string') return '';
  const parts = fullColumnName.split('.');
  return parts.length > 1 ? parts[1].toLowerCase() : fullColumnName.toLowerCase();
}

/**
 * Check if two ON clauses are inverse comparisons
 */
function areInverseComparisons(clause1, clause2) {
  try {
    // Extract operators and operands from both clauses
    let op1, op2, operands1, operands2;
    
    if (clause1.eq) { op1 = 'eq'; operands1 = clause1.eq; }
    else if (clause1.gt) { op1 = 'gt'; operands1 = clause1.gt; }
    else if (clause1.lt) { op1 = 'lt'; operands1 = clause1.lt; }
    else if (clause1.gte) { op1 = 'gte'; operands1 = clause1.gte; }
    else if (clause1.lte) { op1 = 'lte'; operands1 = clause1.lte; }
    else if (clause1.neq) { op1 = 'neq'; operands1 = clause1.neq; }
    else return false;
    
    if (clause2.eq) { op2 = 'eq'; operands2 = clause2.eq; }
    else if (clause2.gt) { op2 = 'gt'; operands2 = clause2.gt; }
    else if (clause2.lt) { op2 = 'lt'; operands2 = clause2.lt; }
    else if (clause2.gte) { op2 = 'gte'; operands2 = clause2.gte; }
    else if (clause2.lte) { op2 = 'lte'; operands2 = clause2.lte; }
    else if (clause2.neq) { op2 = 'neq'; operands2 = clause2.neq; }
    else return false;
    
    // For equality, the operands order doesn't matter
    if (op1 === 'eq' && op2 === 'eq') {
      return (operands1[0] === operands2[1] && operands1[1] === operands2[0]) ||
             (operands1[0] === operands2[0] && operands1[1] === operands2[1]);
    }
    
    // For inequality operators, check for inversions
    const inversePairs = {
      'gt': 'lt',
      'lt': 'gt',
      'gte': 'lte',
      'lte': 'gte'
    };
    
    if (inversePairs[op1] === op2) {
      // For inverted operators, operands must also be swapped
      return operands1[0] === operands2[1] && operands1[1] === operands2[0];
    }
    
    return false;
  } catch (error) {
    console.warn(`Error in areInverseComparisons: ${error.message}`);
    return false;
  }
}

/**
 * Check if all tables from source are present in target (case-insensitive)
 */
function allTablesPresent(sourceTables, targetTables) {
  if (!Array.isArray(sourceTables) || !Array.isArray(targetTables)) {
    return false;
  }
  return sourceTables.every(sourceTable => 
    targetTables.some(targetTable => 
      sourceTable.name.toLowerCase() === targetTable.name.toLowerCase()
    )
  );
}

/**
 * Deduct points for missing tables in the FROM section
 */
function deductForMissingTables(_remaining, from_correct, from_student, config, which_query) {
  if (!config.from_each_missing_table || config.from_each_missing_table.status !== "on") {
    return _remaining;
  }
  
  if (!from_correct.processed || !from_student.processed) {
    return _remaining;
  }
  
  const teacherTables = from_correct.processed.tables;
  const studentTables = from_student.processed.tables;
  const subqueryTables = [];
  
  if (from_student.subqueries && Array.isArray(from_student.subqueries)) {
    for (const subquery of from_student.subqueries) {
      if (subquery && subquery.tables && typeof subquery.tables === 'object') {
        for (const [alias, tableName] of Object.entries(subquery.tables)) {
          if (typeof tableName === 'string') {
            subqueryTables.push({
              name: tableName.toLowerCase(),
              alias: alias.toLowerCase()
            });
          }
        }
      }
    }
  }
  
  for (const teacherTable of teacherTables) {
    const foundInMain = studentTables.some(st => 
      st.name.toLowerCase() === teacherTable.name.toLowerCase()
    );
    const foundInSubquery = subqueryTables.some(st => 
      st.name.toLowerCase() === teacherTable.name.toLowerCase()
    );
    
    if (!foundInMain && !foundInSubquery) {
      _remaining = deduct(_remaining, config.clause_points_from, config.from_each_missing_table);
      addFeedbackAndLog(`${which_query.value} - FROM: Missing table ${teacherTable.originalName}`);
    }
  }
  
  return _remaining;
}

/**
 * Deduct points for incorrect joins in the FROM section
 * This is the main function that implements the join graph approach
 */
function deductForIncorrectJoins(_remaining, from_correct, from_student, config, which_query) {
  if (!config.from_each_wrong_join || config.from_each_wrong_join.status !== "on") {
    return _remaining;
  }
  
  if (!from_correct.processed || !from_student.processed) {
    return _remaining;
  }
  
  // Build join graphs for both solutions
  const teacherGraph = buildJoinGraph(from_correct);
  const studentGraph = buildJoinGraph(from_student);
  
  // Compare the graphs
  const comparison = compareJoinGraphs(teacherGraph, studentGraph, from_correct, from_student);
  
  // If all tables aren't present, skip detailed join checking
  if (!comparison.allTablesPresent) {
    return _remaining;
  }
  
  // Process join issues
  for (const issue of comparison.incorrectJoins) {
    if (issue.type === 'missing_connection') {
      _remaining = deduct(_remaining, config.clause_points_from, config.from_each_wrong_join);
      addFeedbackAndLog(`${which_query.value} - FROM: Missing join between ${issue.source} and ${issue.target}`);
    } 
    else if (issue.type === 'wrong_join_type') {
      // Special handling for natural joins vs explicit joins
      const teacherIsNatural = String(issue.teacherType).toLowerCase().includes('natural');
      const studentIsNatural = String(issue.studentType).toLowerCase().includes('natural');
      
      // If one is natural and one is explicit, check if they're functionally equivalent
      if ((teacherIsNatural && !studentIsNatural) || (!teacherIsNatural && studentIsNatural)) {
        // Get the columns being joined
        const teacherJoinKey = Array.from(teacherGraph.joinDetails.keys()).find(key => 
          key.includes(issue.source) && key.includes(issue.target)
        );
        
        const studentJoinKey = Array.from(studentGraph.joinDetails.keys()).find(key => 
          key.includes(issue.source) && key.includes(issue.target)
        );
        
        if (teacherJoinKey && studentJoinKey) {
          const teacherJoin = teacherGraph.joinDetails.get(teacherJoinKey);
          const studentJoin = studentGraph.joinDetails.get(studentJoinKey);
          
          // For natural joins, we need to check the actual columns being joined
          // Let's assume they're functionally equivalent for now (would need metadata)
          // This is a simplification - ideally you would check the actual columns
          const areEquivalent = true;
          
          if (areEquivalent) {
            // Don't deduct points, they're functionally equivalent
            continue;
          }
        }
      }
      
      // Handle case where LEFT JOIN is swapped with RIGHT JOIN and tables are reversed
      const teacherIsLeft = String(issue.teacherType).toLowerCase().includes('left');
      const teacherIsRight = String(issue.teacherType).toLowerCase().includes('right');
      const studentIsLeft = String(issue.studentType).toLowerCase().includes('left');
      const studentIsRight = String(issue.studentType).toLowerCase().includes('right');
      
      // If teacher uses LEFT and student uses RIGHT (or vice versa)
      if ((teacherIsLeft && studentIsRight) || (teacherIsRight && studentIsLeft)) {
        // Check if the tables are reversed
        const teacherJoinKey = Array.from(teacherGraph.joinDetails.keys()).find(key => 
          key.includes(issue.source) && key.includes(issue.target)
        );
        
        const studentJoinKey = Array.from(studentGraph.joinDetails.keys()).find(key => 
          key.includes(issue.source) && key.includes(issue.target)
        );
        
        if (teacherJoinKey && studentJoinKey) {
          const teacherJoin = teacherGraph.joinDetails.get(teacherJoinKey);
          const studentJoin = studentGraph.joinDetails.get(studentJoinKey);
          
          // Check if the source and target are swapped
          const teacherSource = typeof teacherJoin.source === 'string' ? teacherJoin.source.toLowerCase() : 
                              (teacherJoin.source && teacherJoin.source.name ? teacherJoin.source.name.toLowerCase() : '');
                              
          const teacherTarget = typeof teacherJoin.target === 'string' ? teacherJoin.target.toLowerCase() : 
                              (teacherJoin.target && teacherJoin.target.name ? teacherJoin.target.name.toLowerCase() : '');
          
          const studentSource = typeof studentJoin.source === 'string' ? studentJoin.source.toLowerCase() : 
                              (studentJoin.source && studentJoin.source.name ? studentJoin.source.name.toLowerCase() : '');
                              
          const studentTarget = typeof studentJoin.target === 'string' ? studentJoin.target.toLowerCase() : 
                              (studentJoin.target && studentJoin.target.name ? studentJoin.target.name.toLowerCase() : '');
          
          // If the direction is reversed, the joins are equivalent
          if ((teacherSource === studentTarget && teacherTarget === studentSource) ||
              (teacherSource === issue.source && teacherTarget === issue.target && 
               studentSource === issue.target && studentTarget === issue.source)) {
            // Don't deduct points, they're functionally equivalent
            continue;
          }
        }
      }
      
      // If we get here, deduct points for incorrect join type
      _remaining = deduct(_remaining, config.clause_points_from, config.from_each_wrong_join);
      addFeedbackAndLog(`${which_query.value} - FROM: Incorrect join type between ${issue.source} and ${issue.target}`);
    } 
    else if (issue.type === 'wrong_on_clause' && config.from_on_wrong_part?.status === "on") {
      _remaining = deduct(_remaining, config.clause_points_from, config.from_on_wrong_part);
      addFeedbackAndLog(`${which_query.value} - FROM: Incorrect ON clause in join between ${issue.source} and ${issue.target}`);
    }
  }
  
  return _remaining;
}

/**
 * Deduct points for using more joins than allowed
 */
function deductForExcessJoins(_remaining, from_correct, from_student, config, which_query) {
  if (!config.from_max_joins_allowed || config.from_max_joins_allowed.status !== "on") {
    return _remaining;
  }
  
  if (!from_student) {
    return _remaining;
  }
  
  try {
    let totalJoins = countJoinsInFrom(from_student);
    
    if (from_student.subqueries && Array.isArray(from_student.subqueries)) {
      for (const subquery of from_student.subqueries) {
        if (subquery) {
          totalJoins += countJoinsInFrom(subquery);
        }
      }
    }
    
    if (totalJoins > config.from_max_joins_allowed.num) {
      _remaining = deduct(_remaining, config.clause_points_from, config.from_max_joins_allowed);
      addFeedbackAndLog(`${which_query.value} - FROM: More than the allowed ${config.from_max_joins_allowed.num} joins found`);
    }
  } catch (error) {
    console.warn(`Error in deductForExcessJoins: ${error.message}`);
  }
  
  return _remaining;
}

/**
 * Deduct points for not using a specific join type if required
 */
function deductForIncorrectJoinTypes(_remaining, from_correct, from_student, config, which_query) {
  if (!config.from_use_specific_join || config.from_use_specific_join.status !== "on") {
    return _remaining;
  }
  
  if (!from_student || !from_student.processed) {
    return _remaining;
  }
  
  try {
    const requiredJoinType = config.from_use_specific_join.specific_join.toLowerCase();
    let found = false;
    
    if (from_student.processed.joins) {
      found = from_student.processed.joins.some(join => 
        join.type && join.type.toLowerCase().includes(requiredJoinType)
      );
    }
    
    if (!found && from_student.subqueries && Array.isArray(from_student.subqueries)) {
      for (const subquery of from_student.subqueries) {
        if (!subquery) continue;
        
        const joins = extractJoins(subquery);
        found = joins.some(join => 
          join.type && join.type.toLowerCase().includes(requiredJoinType)
        );
        
        if (found) break;
      }
    }
    
    if (!found) {
      _remaining = deduct(_remaining, config.clause_points_from, config.from_use_specific_join);
      addFeedbackAndLog(`${which_query.value} - FROM: Missing specific join ${config.from_use_specific_join.specific_join}`);
    }
  } catch (error) {
    console.warn(`Error in deductForIncorrectJoinTypes: ${error.message}`);
  }
  
  return _remaining;
}

/**
 * Enhanced comparison for join table names.
 * If the teacher's table is in the natural join group and the student's table is in their natural join group,
 * we consider them equivalent.
 */
function equivalentTable(teacherTable, studentTable, teacherGroup, studentGroup) {
  const norm = (table) => typeof table === 'string' ? table.toLowerCase() : table?.name?.toLowerCase() || '';
  const t = norm(teacherTable);
  const s = norm(studentTable);
  
  if (t === s) return true;
  if (teacherGroup.has(t) && studentGroup.has(s)) return true;
  
  return false;
}

/**
 * Compare join table pairs using the enhanced logic.
 */
function areTablesEquivalentEnhanced(sourceTable1, targetTable1, sourceTable2, targetTable2, teacherGroup, studentGroup) {
  const normalize = (table) => {
    if (typeof table === 'string') return table.toLowerCase();
    return table?.name?.toLowerCase() || '';
  };
  
  const source1 = normalize(sourceTable1);
  const target1 = normalize(targetTable1);
  const source2 = normalize(sourceTable2);
  const target2 = normalize(targetTable2);
  
  // Direct match
  if ((source1 === source2 && target1 === target2) || 
      (source1 === target2 && target1 === source2)) {
    return true;
  }
  
  // Check for natural join group membership
  const source1InTeacherGroup = teacherGroup.has(source1);
  const target1InTeacherGroup = teacherGroup.has(target1);
  const source2InStudentGroup = studentGroup.has(source2);
  const target2InStudentGroup = studentGroup.has(target2);
  
  // If both teacher tables are in natural join group
  if (source1InTeacherGroup && target1InTeacherGroup) {
    // If student is using explicit joins, we just need to verify that the tables exist
    // in the student solution in any join
    return true;
  }
  
  // If student tables are in natural join group
  if (source2InStudentGroup && target2InStudentGroup) {
    // Similar logic for teacher using explicit joins
    return true;
  }
  
  // If mixed (one table in group, one not), check specific combinations
  if (source1InTeacherGroup) {
    return source2InStudentGroup || source2 === source1 || target2 === source1;
  }
  
  if (target1InTeacherGroup) {
    return target2InStudentGroup || source2 === target1 || target2 === target1;
  }
  
  // Default to standard comparison
  return (source1 === source2 && target1 === target2) || 
         (source1 === target2 && target1 === source2);
}