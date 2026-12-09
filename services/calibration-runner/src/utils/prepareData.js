// FUNCTION: ValidateAndProcess (actualValue, graderValue, maxPoints)
export function validateAndProcess(data) {
  return data.reduce((acc, item) => {
    const actualValue = parseFloat(item.actualValue);
    const graderValue = parseFloat(item.graderValue);
    const maxPoints = parseFloat(item.maxPoints);

    if (
      actualValue != null &&
      !isNaN(actualValue) &&
      graderValue != null &&
      !isNaN(graderValue) &&
      maxPoints != null &&
      !isNaN(maxPoints) &&
      maxPoints > 0 // Added check for maxPoints > 0
    ) {
      const { message, ...filteredItem } = item; // Remove 'message'

      acc.push({
        ...filteredItem,
        actualValue,    // Converted to number
        graderValue,    // Converted to number
        maxPoints       // Converted to number
      });
    } else {
      
    }
    return acc;
  }, []);
}

// FUNCTION: CalculateMSE
export function calculateMSE(data) {
  // Check if the data array is empty or invalid
  if (!data || !Array.isArray(data) || data.length === 0) {
    console.warn("calculateMSE: Data array is empty or invalid");
    return null; // Return null to indicate no valid calculation possible
  }

  try {
  // Remove any invalid data points and ensure numeric types
  const processedData = validateAndProcess(data);

    // Check if processed data is empty
    if (processedData.length === 0) {
      console.warn("calculateMSE: No valid data points after processing");
      return null; // Return null to indicate no valid calculation possible
    }

  // Calculate the sum of squared normalized differences
    let sumOfSquaredDifferences = 0;
    let validPointsCount = 0;
    
    processedData.forEach((item) => {
    // Ensure maxPoints is available and greater than zero to avoid division by zero
    if (typeof item.maxPoints !== 'number' || item.maxPoints === 0) {
        console.warn(`calculateMSE: Invalid maxPoints for item, skipping: ${JSON.stringify(item)}`);
        return; // Skip this item
    }

    const difference = item.actualValue - item.graderValue;
    const normalizedDifference = difference / item.maxPoints; // Normalize by max points
      sumOfSquaredDifferences += Math.pow(normalizedDifference, 2); // Square the normalized difference
      validPointsCount++;
    });

    // Check if we have any valid points after processing
    if (validPointsCount === 0) {
      console.warn("calculateMSE: No valid points found after filtering");
      return null;
    }

  // Calculate the mean of these squared normalized differences
    const mse = sumOfSquaredDifferences / validPointsCount;

    // Validate the result
    if (typeof mse !== 'number' || isNaN(mse) || !isFinite(mse)) {
      console.warn("calculateMSE: Invalid MSE calculated");
      return null;
    }

  // Return the mean squared error
  return mse;
    
  } catch (error) {
    console.error("calculateMSE: Error during calculation:", error);
    return null; // Return null on any error
  }
}

// FUNCTION: Calculate a reasonable fallback MSE based on the dataset
export function calculateFallbackMSE(data, reason = "unknown") {
  console.warn(`calculateFallbackMSE: Using fallback MSE calculation. Reason: ${reason}`);
  
  if (!data || !Array.isArray(data) || data.length === 0) {
    // Worst case scenario - complete mismatch
    console.warn("No data available for fallback calculation, assuming worst case");
    return 1.0; // Normalized worst case (100% error)
  }

  try {
    // Calculate a pessimistic estimate based on available data
    const processedData = validateAndProcess(data);
    
    if (processedData.length === 0) {
      return 1.0; // Worst case
    }

    // Calculate worst-case scenario: assume all predictions were maximally wrong
    const worstCaseMSE = processedData.reduce((acc, item) => {
      if (item.maxPoints > 0) {
        // Assume maximum possible error (full points difference)
        const maxError = Math.pow(item.maxPoints / item.maxPoints, 2); // Normalized = 1
        return acc + maxError;
      }
      return acc;
    }, 0) / processedData.length;

    return Math.min(worstCaseMSE, 1.0); // Cap at 1.0 (100% error)
    
  } catch (error) {
    console.error("calculateFallbackMSE: Error in fallback calculation:", error);
    return 1.0; // Ultimate fallback
  }
}

// FUNCTION: ExtractNumber
export function extractNumber(lastID) {
  const matches = lastID.match(/\d+/); // This regex finds one or more digits in the string
  return matches ? parseInt(matches[0], 10) : 0; // If digits are found, convert to integer, otherwise return 0
}
