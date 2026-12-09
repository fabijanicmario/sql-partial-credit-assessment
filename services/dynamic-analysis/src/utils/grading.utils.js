// Utility functions for grading
import StaticAnalysis from "../analysis.js";

/**
 * Deducts a percentage based on a specific setting.
 * @param {number} currentPoints - Current points value.
 * @param {number} sectionPercentage - Section's percentage.
 * @param {Object} setting - Settings object containing deduction percentage.
 * @param {number} maxPoints - Maximum points allowed (optional, for ceiling enforcement).
 * @returns {number} Updated points after deduction.
 */
export function deduct(currentPoints, sectionPercentage, setting, maxPoints = null) {
  const deductionPercentage = setting.deduct / 100;
  const deductionAmount = sectionPercentage * deductionPercentage;
  const newPoints = currentPoints - deductionAmount;
  
  // Ensure points don't go below 0
  const clampedPoints = Math.max(0, newPoints);
  
  // Enforce max_points ceiling if provided
  if (maxPoints !== null) {
    return Math.min(clampedPoints, maxPoints);
  }
  
  return clampedPoints;
}

export function uniq(a) {
  let uniqueArray = a.filter(function(item, pos) {
    return a.indexOf(item) == pos;
  })

  return uniqueArray;
}

// Add feedback and log message
export function addFeedbackAndLog(message) {
  console.log(`[-] ${message}`);
  StaticAnalysis.feedbackList.push(message);
}
