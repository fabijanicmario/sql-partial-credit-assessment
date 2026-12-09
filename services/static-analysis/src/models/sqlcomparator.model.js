export default class SqlComparator {
  constructor() {
    this.sqlKeywords = [
      "select",
      "from",
      "where",
      "between",
      "and",
      "order",
      "asc",
      "desc",
      "group",
      "having",
      "join",
      "on",
      "case",
      "when",
      "then",
      "else",
      "end",
    ];
  }

  levenshteinDistance(s, t) {
    if (s.length === 0) return t.length;
    if (t.length === 0) return s.length;

    const v0 = new Array(t.length + 1).fill(0);
    const v1 = new Array(t.length + 1).fill(0);

    for (let i = 0; i < v0.length; i++) v0[i] = i;

    for (let i = 0; i < s.length; i++) {
      v1[0] = i + 1;

      for (let j = 0; j < t.length; j++) {
        const cost = s[i] === t[j] ? 0 : 1;
        v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
      }

      for (let j = 0; j < v0.length; j++) v0[j] = v1[j];
    }

    return v1[t.length];
  }

  findBestMatch(keyword, keywords) {
    let bestMatch = "";
    let bestScore = Infinity; // Lower scores are better.
  
    // Check for exact matches first
    const exactMatches = keywords.filter(word => word === keyword);
    if (exactMatches.length > 0) {
      return { word: exactMatches[0], score: 0 };
    }
  
    // Check for starting matches without immediately returning to ensure the best match is found
    const startingMatches = keywords.filter(word => word.startsWith(keyword));
    if (startingMatches.length === 1) {
      return {word: startingMatches[0], score: 0};
    }
  
    keywords.forEach((word) => {
      let score = this.levenshteinDistance(keyword, word);
  
      // Increase priority for words that start with the same letters
      if (word.startsWith(keyword)) {
        score -= keyword.length * 2; // Double the reduction for starting with the same letters
      }
  
      if (score < bestScore) {
        bestScore = score;
        bestMatch = word;
      }
    });
  
    return {word: bestMatch, score: bestScore};
  }

  normalizeAndTokenizeSql(sql) {
    // First, normalize the SQL string to lower case.
    let normalizedSql = sql.toLowerCase();

    // This regex matches either quoted strings or sequences of non-whitespace characters.
    // It includes support for both single and double quotes.
    const regex = /'([^']*)'|"([^"]*)"|(\S+)/g;

    // Use regex to find all matches.
    let matches;
    let tokens = [];
    while ((matches = regex.exec(normalizedSql)) !== null) {
        // matches[1] is the captured group for single-quoted strings,
        // matches[2] is for double-quoted strings,
        // and matches[3] is for unquoted sequences of non-whitespace characters.
        // We add the matched value (ignoring undefined captures) to the tokens array.
        tokens.push(matches[1] || matches[2] || matches[3]);
    }

    // The filter step removes any empty strings, but given the regex used,
    // there shouldn't be any empty strings at this point. It's kept here as a precaution.
    return tokens.filter(token => token && token.trim());
}

  compareSqlTokens(correctTokens, wrongTokens) {
    const errors = [];

    // Prepare CorrectTokens and WrongTokens
    let preparedCorrectTokens = correctTokens.filter((token) => !token.includes("*"));
    let preparedWrongTokens = wrongTokens.filter((token) => !token.includes("*"));

    preparedCorrectTokens = preparedCorrectTokens.flatMap(value => value.includes('.') ? [value, ...value.split('.')] : value);
    preparedWrongTokens = preparedWrongTokens.flatMap(value => value.includes('.') ? [value, ...value.split('.')] : value);

    // Detect wrong tokens
    for (let i = 0; i < preparedWrongTokens.length; i++) {
      // Get Word
      const element = preparedWrongTokens[i];
      
     // Try to find word in correct solution
      if (!preparedCorrectTokens.includes(element)) {
        // Try to find similar word in correct solution array with words with Levenshtein distance

        let found = false;

        let { word, score } = this.findBestMatch(element, this.sqlKeywords);

        if (score <= 2) {
          // Check if the word is a keyword, also check if element is not number or math expression (+,-,*,/, <, >, =, etc.) or a bracket
    
          if(element !== word && !element.match(/^[0-9]+$/) && !element.match(/^[+-/*<>=]/) && !element.match(/^[()]/)) {
            errors.push(
              `[🚧] TOKENIZER ALERT: Unexpected SQL keyword or structure "${element}" at position ${i + 1}`
            );
          }
          found = true;
        }

        if (!found) {

          // Try to trim and remove special characters
          let trimmedElement = element.replace(/[^a-zA-Z0-9]/g, "");
          if(!preparedCorrectTokens.includes(trimmedElement)){
            // console.log(element);
            // console.log(preparedCorrectTokens);
            //errors.push(`[🚧] TOKENIZER ALERT: Misplaced SQL keyword or structure "${element}" at position ${i + 1}`);
          }
          //return;
        }        
      }
    }

    // Check for missing tokens
    for (let i = 0; i < preparedCorrectTokens.length; i++) {
      const element = preparedCorrectTokens[i];
      if (!preparedWrongTokens.includes(element) && this.sqlKeywords.includes(element)) {
        errors.push(
          `[🚧] TOKENIZER ALERT: Missing SQL keyword or structure "${element}" at position ${i + 1}`
        );
      }
    }

    return errors;
  }

  compareSql(correctSolution, wrongSolution, errorsList = []) {
    console.log("[🔎] Analyzing the structure of the SQL query.");
    const correctTokens = this.normalizeAndTokenizeSql(correctSolution);
    const wrongTokens = this.normalizeAndTokenizeSql(wrongSolution);

    let errors = this.compareSqlTokens(correctTokens, wrongTokens);

    if (errorsList != null && errorsList.length > 0) {
      errorsList.forEach((element) => {
        if (!element.includes("{StringEnd}") && !element.includes("Expecting {.}")) {
          errors.push(`[🚧] TOKENIZER PARSER: ${element}`);
        }
      });
    }

    if (errors.length > 0) {
      console.log("[✅] Found differences/errors!");
      return errors;
    } else {
      console.log("[❌] No differences found. The issue might be logical rather than syntactical.");
      return null;
    }
  }
}
