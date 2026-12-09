import { python } from "pythonia";
import { getBackbone } from "../services/backbone.service.js";

// Class to parse a SQL query
export default class Parser {
  constructor(_string, _subquery = false) {
    this.original = _string;
    this.backbone = null;
    this.parsed_tree = null;
    this.error = null;
    this.error_message = null;
    this.subquery = _subquery;
  }

  // Initialize Python script with timeout for security
  // async initialize() {
  //   try {
  //     // Add timeout to prevent hanging Python processes
  //     const initPromise = python("../backbone/backbone.py");
  //     const timeoutPromise = new Promise((_, reject) => {
  //       setTimeout(() => reject(new Error('Python initialization timeout')), 30000);
  //     });
      
  //     this.backbone = await Promise.race([initPromise, timeoutPromise]);
  //   } catch (error) {
  //     console.error('[❌] Failed to initialize Python backbone:', error);
  //     throw new Error('Parser initialization failed - potential security issue');
  //   }
  // }

  async initialize() {
    try {
      this.backbone = await getBackbone();
    } catch (error) {
      console.error('[❌] Failed to initialize Python backbone:', error);
      throw new Error('Parser initialization failed - potential security issue');
    }
}
// initialize (nova verzija; stara je iznad)

  // Extra arguments can be passed if needed
  async getData(methodName, ...args) {
    try {
      const method = this.backbone[methodName];
      
      // Add timeout to prevent hanging Python calls
      const parsePromise = method(this.original, ...args);
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`Python method ${methodName} timeout`)), 25000);
      });
      
      const result = await Promise.race([parsePromise, timeoutPromise]);
      const response = JSON.parse(result);
      
      this.parsed_tree = this.parsed_tree === null ? response.full_parsed_tree : this.parsed_tree;
      delete response.full_parsed_tree;
      return response;
    } catch (error) {
      if (!this.error) {
        console.error(`[❌] Error in parsing for method ${methodName}:`, error.message);
        this.error = methodName;
        if(global._debug) {
          console.log(error);
        }
      }
      throw error; // Re-throw to be handled by caller
    }
  }

  // Prepare the Abstract Syntax Tree (AST) from the parsed data
  async prepareAst() {
    if (!this.backbone) {
      throw new Error("[❌] Parser not initialized. Call initialize() first.");
    }

    try {
      let clearAllMsg = this.backbone["clear_exceptions"];
      await clearAllMsg();
      const fromData = await this.getData("get_from_parserd_tree", this.subquery);

      let prepareObject = {
        parsed_tree: this.parsed_tree,
        from: fromData,
        where: await this.getData("get_where_parserd_tree", this.subquery),
        group: await this.getData("get_group_parserd_tree", this.original, this.subquery),
        select: await this.getData("get_select_parserd_tree", this.subquery),
        order: await this.getData("get_order_parserd_tree", this.subquery),
        having: await this.getData("get_having_parserd_tree", this.subquery),
      };

      // Prepare Error Message
      let findAllErrors = this.backbone["get_exceptions"];
      let errorResponse = JSON.parse(await findAllErrors());
      this.error_message = errorResponse;

      let findSubqueries = [];

      for (const [key, value] of Object.entries(prepareObject)) {
        if(key === "parsed_tree") {
          continue;
        }

        if (value && value.subqueries && value.subqueries.length > 0) {
          for (const subquery of value.subqueries) {
            let additional_parser = new Parser(subquery.original_query, true);
            await additional_parser.initialize();
            let _get_response = await additional_parser.prepareAst();

            findSubqueries.push({ key, value: _get_response });
          }
        }
      }

      prepareObject.all_subqueries = findSubqueries;
      return prepareObject;
    } catch (error) {
      console.error("[❌] Error in prepareAst:", error);
      console.error("[❌] SQL upit koji je uzrokovao grešku:", this.original);  
    } finally {
      //python.exit();
    }
  }
}
