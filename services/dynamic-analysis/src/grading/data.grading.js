// Import
import { deduct, addFeedbackAndLog } from "../utils/grading.utils.js";

// Functions related to grading the DATA section

// Grade the DATA section of the SQL query
export function gradeDataSection(_remaining, teacher_solution, student_solution, config) {
  // Log grading start for the DATA section
  _remaining = deductForWrongNumberOfRows(_remaining, teacher_solution, student_solution, config);
  _remaining = deductForWrongRows(_remaining, teacher_solution, student_solution, config);
  _remaining = deductForWrongOrderRows(_remaining, teacher_solution, student_solution, config);

  // Log grading completion for the CONSTRUCTION section
  console.log(`[✅] CONSTRUCTION: Section finished grading`);
  
  // Help garbage collection by clearing large arrays
  teacher_solution = null;
  student_solution = null;

  return _remaining;
}

// Deduct points for Wrong Number of Rows
function deductForWrongNumberOfRows(_remaining, teacher_solution, student_solution, config) {
  if (config.wrong_number_of_rows && config.wrong_number_of_rows.status === "on") {
    if (teacher_solution.length !== student_solution.length) {
      // Deduct points for wrong number of rows
      _remaining = deduct(_remaining, config.clause_points_data, config.wrong_number_of_rows, config.max_points);
      addFeedbackAndLog(`DATA: Wrong number of rows. [Student has: ${student_solution.length} rows, Teacher has: ${teacher_solution.length} rows]`);
    }
  }
  return _remaining;
}

// Deduct points for Wrong Rows
function deepEqual(obj1, obj2) {
  // Quick reference check
  if (obj1 === obj2) return true;
  
  // Check if one is null/undefined but not the other
  if (obj1 == null || obj2 == null) return false;
  
  // Check if they're different types
  if (typeof obj1 !== typeof obj2) return false;
  
  // Check if they're not objects (primitive comparison)
  if (typeof obj1 !== 'object') return obj1 === obj2;
  
  // Get keys for both objects
  const keys1 = Object.keys(obj1);
  const keys2 = Object.keys(obj2);
  
  // Quick length check
  if (keys1.length !== keys2.length) return false;
  
  // Check if all keys in obj1 exist in obj2 with same values
  return keys1.every(key => {
    // Check if the key exists in obj2
    if (!obj2.hasOwnProperty(key)) return false;
    
    const val1 = obj1[key];
    const val2 = obj2[key];
    
    // Handle null/undefined
    if (val1 == null || val2 == null) return val1 === val2;
    
    // Recursively compare nested objects
    if (typeof val1 === 'object' && typeof val2 === 'object') {
      return deepEqual(val1, val2);
    }
    
    // Compare primitives
    return val1 === val2;
  });
}

function synchronizeAttributes(arr1, arr2) {
  // Early exit for empty arrays
  if (arr1.length === 0 || arr2.length === 0) {
    return [arr1, arr2];
  }
  
  // Take a sample for attribute analysis to reduce memory usage
  const sampleSize = Math.min(100, arr1.length, arr2.length);
  const sample1 = arr1.slice(0, sampleSize);
  const sample2 = arr2.slice(0, sampleSize);
  
  // Helper function to get unique attributes from a sample of objects
  function getUniqueAttributes(sample) {
    const attributes = new Set();
    for (let i = 0; i < sample.length; i++) {
      const keys = Object.keys(sample[i]);
      for (let j = 0; j < keys.length; j++) {
        attributes.add(keys[j]);
      }
    }
    return attributes;
  }

  // Get unique attributes from both samples
  const attributes1 = getUniqueAttributes(sample1);
  const attributes2 = getUniqueAttributes(sample2);

  // Find common attributes without converting to array
  const commonAttributes = new Set();
  attributes1.forEach(attr => {
    if (attributes2.has(attr)) {
      commonAttributes.add(attr);
    }
  });
  
  // If no common attributes, return original arrays
  if (commonAttributes.size === 0) {
    return [arr1, arr2];
  }

  // Convert common attributes to array for faster lookups
  const commonAttrsArray = Array.from(commonAttributes);
  
  // Helper function to create a new object with only common attributes
  function filterObject(obj, commonAttrs) {
    const result = {};
    for (let i = 0; i < commonAttrs.length; i++) {
      const key = commonAttrs[i];
      if (obj.hasOwnProperty(key)) {
        result[key] = obj[key];
      }
    }
    return result;
  }

  // Process arrays in batches to reduce memory pressure
  const batchSize = 1000;
  const result1 = [];
  const result2 = [];
  
  // Process first array in batches
  for (let i = 0; i < arr1.length; i += batchSize) {
    const end = Math.min(i + batchSize, arr1.length);
    for (let j = i; j < end; j++) {
      result1.push(filterObject(arr1[j], commonAttrsArray));
    }
    // Free memory of processed objects
    if (i + batchSize < arr1.length && global.gc) {
      try { global.gc(); } catch (e) { /* ignore */ }
    }
  }
  
  // Process second array in batches
  for (let i = 0; i < arr2.length; i += batchSize) {
    const end = Math.min(i + batchSize, arr2.length);
    for (let j = i; j < end; j++) {
      result2.push(filterObject(arr2[j], commonAttrsArray));
    }
    // Free memory of processed objects
    if (i + batchSize < arr2.length && global.gc) {
      try { global.gc(); } catch (e) { /* ignore */ }
    }
  }

  return [result1, result2];
}

function correctWrongArray(wrongArray, correctArray) {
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

  // Iterate over wrongArray and correct the structure
  wrongArray.forEach((item) => {
    Object.keys(item).forEach((key) => {
      const correctItemsByKey = correctMap[key];
      if (correctItemsByKey) {
        const correctItem = correctItemsByKey[item[key]];
        if (correctItem) {
          Object.keys(item).forEach((itemKey) => {
            if (Array.isArray(item[itemKey])) {
              item[itemKey] = correctItem[itemKey];
            }
          });
        }
      }
    });
  });

  return wrongArray;
}

function needsCorrection(wrongArray, correctArray) {
  // If correct array contains an array, than we don't need to correct anything
  if (correctArray.some((item) => Object.values(item).some((value) => Array.isArray(value)))) {
    return false;
  }

  // Check if any attribute in any object is an array
  return wrongArray.some((item) => Object.values(item).some((value) => Array.isArray(value)));
}

// Efficient hash-based row comparison using minimal memory
function deductForWrongRows(_remaining, teacher_solution, student_solution, config) {
  if (config.wrong_rows && config.wrong_rows.status === "on") {
    let partial_check = false;

    console.log(`[ℹ️] Using efficient hash-based comparison for ${student_solution.length}/${teacher_solution.length} rows`);

    // Create hash sets for O(1) lookup - much more memory efficient than arrays
    const teacherHashes = new Set();
    const studentHashes = new Set();
    
    // Stream processing - process one row at a time instead of loading everything
    try {
      // Hash teacher rows (streaming)
      for (let i = 0; i < teacher_solution.length; i++) {
        const hash = hashRow(teacher_solution[i]);
        teacherHashes.add(hash);
        
        // Periodic cleanup to prevent memory buildup
        if (i % 1000 === 0 && global.gc) {
          try { global.gc(); } catch (e) { /* ignore */ }
        }
      }
      
      // Hash student rows and check for differences (streaming)
      let matchingRows = 0;
      for (let i = 0; i < student_solution.length; i++) {
        const hash = hashRow(student_solution[i]);
        studentHashes.add(hash);
        
        if (teacherHashes.has(hash)) {
          matchingRows++;
        }
        
        // Periodic cleanup
        if (i % 1000 === 0 && global.gc) {
          try { global.gc(); } catch (e) { /* ignore */ }
        }
      }
      
      // Fast set-based comparison instead of nested loops
      const teacherSize = teacherHashes.size;
      const studentSize = studentHashes.size;
      const commonRows = matchingRows;
      
      // Check if datasets are significantly different
      const similarity = commonRows / Math.max(teacherSize, studentSize);
      
      if (similarity < 0.8) { // 80% similarity threshold
        _remaining = deduct(_remaining, config.clause_points_data, config.wrong_rows, config.max_points);
        addFeedbackAndLog(`DATA: Wrong row values (${Math.round(similarity * 100)}% similarity).`);
        partial_check = true;
        
        // Efficient partial credit calculation
        if (config.partial_correct_rows && config.partial_correct_rows.status === "on" && commonRows > 0) {
          _remaining = deduct(_remaining, config.clause_points_data, config.partial_correct_rows, config.max_points);
          addFeedbackAndLog(`DATA: ${commonRows} partially correct rows found.`);
        }
      }
      
    } catch (error) {
      console.log(`[⚠️] Hash-based comparison failed: ${error.message}`);
      // Fallback to simple count comparison
      if (teacher_solution.length !== student_solution.length) {
        _remaining = deduct(_remaining, config.clause_points_data, config.wrong_rows, config.max_points);
        addFeedbackAndLog(`DATA: Different row counts (fallback comparison).`);
      }
    }
  }
  return _remaining;
}

// Fast hash function for rows - O(1) memory, O(k) time where k is row size
function hashRow(row) {
  try {
    // Sort keys for consistent hashing regardless of property order
    const sortedKeys = Object.keys(row).sort();
    const values = sortedKeys.map(key => String(row[key] ?? ''));
    const rowString = values.join('|');
    
    // Use fast hash instead of crypto for better performance
    return fastHash(rowString);
  } catch (e) {
    // Fallback to simple string representation
    return String(Object.values(row).join('|'));
  }
}

// Simple fast hash function (much faster than crypto)
function fastHash(str) {
  let hash = 0;
  if (str.length === 0) return hash;
  
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return hash;
}

// Efficient order comparison using positional sampling
function deductForWrongOrderRows(_remaining, teacher_solution, student_solution, config) {
  if (config.wrong_order_rows && config.wrong_order_rows.status === "on") {
    // Skip if empty arrays
    if (!teacher_solution.length || !student_solution.length) {
      return _remaining;
    }
    
    console.log(`[ℹ️] Using efficient positional sampling for order comparison`);
    
    try {
      // Sample strategic positions instead of comparing everything
      const positions = getSamplePositions(Math.min(teacher_solution.length, student_solution.length));
      let orderMatches = 0;
      
      for (const pos of positions) {
        if (pos < teacher_solution.length && pos < student_solution.length) {
          const teacherHash = hashRow(teacher_solution[pos]);
          const studentHash = hashRow(student_solution[pos]);
          
          if (teacherHash === studentHash) {
            orderMatches++;
          }
        }
      }
      
      // If less than 70% of sampled positions match, order is wrong
      const orderSimilarity = orderMatches / positions.length;
      if (orderSimilarity < 0.7) {
        _remaining = deduct(_remaining, config.clause_points_data, config.wrong_order_rows, config.max_points);
        addFeedbackAndLog(`DATA: Wrong order of rows (${Math.round(orderSimilarity * 100)}% positional match).`);
      }
      
    } catch (error) {
      console.log(`[⚠️] Efficient order comparison failed: ${error.message}`);
    }
  }
  return _remaining;
}

// Get strategic positions for sampling (beginning, middle, end + some random)
function getSamplePositions(arrayLength) {
  const positions = new Set();
  
  // Always check first few and last few positions
  for (let i = 0; i < Math.min(3, arrayLength); i++) {
    positions.add(i);
    positions.add(arrayLength - 1 - i);
  }
  
  // Add some middle positions
  const middle = Math.floor(arrayLength / 2);
  for (let i = -2; i <= 2; i++) {
    const pos = middle + i;
    if (pos >= 0 && pos < arrayLength) {
      positions.add(pos);
    }
  }
  
  // Add a few random positions for better coverage
  for (let i = 0; i < 5; i++) {
    positions.add(Math.floor(Math.random() * arrayLength));
  }
  
  return Array.from(positions).sort((a, b) => a - b);
}

// Sort keys within each object in an array
function sortedObjectArray(array) {
  const sorted = [];
  for (let i = 0; i < array.length; i++) {
    sorted.push(sortObjectKeys(array[i]));
  }
  return sorted;
}

// Sort the keys of an object
function sortObjectKeys(obj) {
  const sorted = {};
  Object.keys(obj).sort().forEach(key => {
    sorted[key] = obj[key];
  });
  return sorted;
}

// Compare arrays of objects without using JSON.stringify on the whole array
function areArraysEquivalent(arr1, arr2) {
  if (arr1.length !== arr2.length) return false;
  
  for (let i = 0; i < arr1.length; i++) {
    // Compare objects individually using a more efficient approach
    if (!areObjectsEquivalent(arr1[i], arr2[i])) {
      return false;
    }
  }
  return true;
}

// Compare two objects without using JSON.stringify
function areObjectsEquivalent(obj1, obj2) {
  const keys1 = Object.keys(obj1);
  const keys2 = Object.keys(obj2);
  
  if (keys1.length !== keys2.length) return false;
  
  for (let i = 0; i < keys1.length; i++) {
    const key = keys1[i];
    if (!obj2.hasOwnProperty(key)) return false;
    
    const val1 = obj1[key];
    const val2 = obj2[key];
    
    // Handle null values
    if (val1 === null || val2 === null) {
      if (val1 !== val2) return false;
      continue;
    }
    
    // Compare by type
    if (typeof val1 !== typeof val2) return false;
    
    // Recursively compare objects
    if (typeof val1 === 'object') {
      if (!areObjectsEquivalent(val1, val2)) return false;
    } else if (val1 !== val2) {
      return false;
    }
  }
  
  return true;
}

// Check if a collection has any row similar to a target row
function hasSimilarRow(collection, targetRow) {
  for (let i = 0; i < collection.length; i++) {
    if (deepEqual(collection[i], targetRow)) {
      return true;
    }
  }
  return false;
}

// Helper function to sample an array evenly without using too much memory
function sampleArrayEvenly(array, sampleSize) {
  if (array.length <= sampleSize) return array;
  
  const result = [];
  const step = Math.floor(array.length / sampleSize);
  
  for (let i = 0; i < array.length; i += step) {
    result.push(array[i]);
    if (result.length >= sampleSize) break;
  }
  
  return result;
}

// These old comparison functions are no longer needed with hash-based algorithms
