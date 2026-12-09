// Utility functions for grading
import StaticAnalysis from "../analysis.js";

/**
 * Deducts a percentage based on a specific setting.
 * @param {number} currentPercentage - Current percentage value.
 * @param {number} sectionPercentage - Section's percentage.
 * @param {Object} setting - Settings object containing deduction percentage.
 * @returns {number} Updated percentage after deduction.
 */
export function deduct(currentPercentage, sectionPercentage, setting) {
  const deductionPercentage = setting.deduct / 100;
  const deductionAmount = sectionPercentage * deductionPercentage;
  return Math.max(0, currentPercentage - deductionAmount);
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
