import pkg from "node-sql-parser";
const { Parser } = pkg;
import { prepareQueryForParsing, listwrap } from "./utils.js";

class FromParsedTree {
  constructor(query) {
    this.innerJoinOptions = ["join", "inner join"];
    this.leftJoinOptions = ["left join", "left outer join"];
    this.rightJoinOptions = ["right join", "right outer join"];
    this.fullJoinOptions = ["full outer join", "full join"];
    this.allJoinOptions = [
      ...this.innerJoinOptions,
      ...this.leftJoinOptions,
      ...this.rightJoinOptions,
      ...this.fullJoinOptions,
    ];

    try {
      query = prepareQueryForParsing(query);
      const parser = new Parser();

      let tmpParser = parser.astify(query);
      this.fullParsedTree = (Array.isArray(tmpParser) ? tmpParser[0] : tmpParser);
      
      
    } catch (e) {
      console.log(
        "[TRACE] Unable to parse FROM section of the student answer."
      );
      console.error(e);
      this.clauseFrom = "";
      this.tables = {}; // Change this line
      this.predicates = "";
      return;
    }

    // console.log("------------------");
    // console.log("FROM PARSED TREE");
    //console.log(this.fullParsedTree);
    //console.log("------------------");

    //console.log(this.fullParsedTree.from);
    this.clauseFrom = listwrap(this.fullParsedTree.from);
    this.tables = this.extractTables();
    this.predicates = this.extractPredicates();
  }

  typeOfJoin(o) {
    if (typeof o === "object") {
      for (const key in o) {
        if (this.allJoinOptions.includes(o[key]?.toLowerCase())) {
          return o[key]?.toLowerCase();
        }
      }
    }
    return null;
  }

  kindOfJoin(joinType) {
    if (joinType === "natural join") {
      return "natural";
    }
    if (this.innerJoinOptions.includes(joinType)) {
      return "inner";
    }
    if (this.leftJoinOptions.includes(joinType)) {
      return "left";
    }
    if (this.rightJoinOptions.includes(joinType)) {
      return "right";
    }
    if (this.fullJoinOptions.includes(joinType)) {
      return "full";
    }
    return null;
  }

  extractTables() {
    let tables = {};

    for (let joinEntry of this.clauseFrom) {
      let [table, as] = this._extractTableNameAlias(joinEntry);
      if (typeof table !== "string") {
        console.log(
          "[TRACE] FROM section: Unable to extract table from subquery."
        );
        continue;
      }
      if (!(as.toLowerCase() in tables)) {
        tables[as.toLowerCase()] = table.toLowerCase();
      }
    }

    return tables;
  }

  _extractTableNameAlias(o) {
    let t = null;
    let a = null;

    if (o.table) {
      t = o.table;
      a = o.as || o.table;
    }
    // If it's a join
    else if (o.join) {
      t = o.table;
      a = o.as || o.table;
    }

    return [t, a];
  }

  extractPredicates() {
    let predicates = [];

    for (let joinEntry of this.clauseFrom) {
      let p = this._extractPredicate(joinEntry);
      if (p !== null) {
        // If it's a right join, convert it to a left join.
        if (p["join_type"] === "right") {
          let tmp = p["table_from"];
          p["table_from"] = p["table_to"];
          p["table_to"] = tmp;
          p["join_type"] = "left";
        }

        // For inner join in FROM, use alphabetically smaller table.
        if (p["join_type"] === "inner" && p["table_from"] > p["table_to"]) {
          let tmp = p["table_from"];
          p["table_from"] = p["table_to"];
          p["table_to"] = tmp;
        }

        // Ensure columns are alphabetically ordered.
        if (p["column_from"] > p["column_to"]) {
          let tmp = p["column_from"];
          p["column_from"] = p["column_to"];
          p["column_to"] = tmp;
        }

        predicates.push(p);
      }
    }

    return predicates;
  }

  _extractPredicate(o) {
    if (!o.join) {
      return null;
    }

    
    let joinType = o.join.toLowerCase();
    let joinKind = this.kindOfJoin(joinType);

    if (
      !o.on ||
      !o.on.type ||
      o.on.type !== "binary_expr" ||
      !o.on.left ||
      !o.on.right
    ) {
      console.log("Only equi-joins are supported");
      return null;
    }

    let partsA = this._splitColumnRef(o.on.left);
    let partsB = this._splitColumnRef(o.on.right);
    if (!partsA || !partsB) {
      return null;
    }

    return {
      table_from: this.tables[partsA[0].toLowerCase()].toLowerCase(),
      table_to: this.tables[partsB[0].toLowerCase()].toLowerCase(),
      column_from: partsA[1].toLowerCase(),
      column_to: partsB[1].toLowerCase(),
      join_type: joinKind,
      join_type_original: joinKind,
    };
  }

  _splitColumnRef(columnRef) {
    if (
      columnRef.type !== "column_ref" ||
      !columnRef.column ||
      !columnRef.table
    ) {
      console.log(
        "When joining, you must use either aliases or table names; only column names are not allowed"
      );
      return null;
    }

    return [columnRef.table, columnRef.column];
  }

  normalize(columnList) {
    let retval = [];
    for (let c of columnList) {
      if (typeof c !== "string") {
        continue;
      }
      let tablesInFrom = c.split(".");
      if (tablesInFrom.length === 1) {
        if (Object.keys(this.tables).length === 1) {
          retval.push(`${Object.values(this.tables)[0]}.${c}`);
        } else {
          console.log(
            "[TRACE] Column has no alias, but FROM contains several tables."
          );
        }
      } else if (tablesInFrom.length === 2) {
        retval.push(`${this.tables[tablesInFrom[0]]}.${tablesInFrom[1]}`);
      } else {
        console.log("[TRACE] Too many columns.");
      }
    }
    return retval;
  }

  firstTable() {
    if (this.tables && Object.keys(this.tables).length > 0) {
      try {
        return this.tables[Object.keys(this.tables)[0]];
      } catch (e) {
        return null;
      }
    }
    return null;
  }
}

export default FromParsedTree;
