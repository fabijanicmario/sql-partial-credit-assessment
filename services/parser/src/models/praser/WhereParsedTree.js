import pkg from "node-sql-parser";
const { Parser } = pkg;
import { prepareQueryForParsing, listwrap } from "./utils.js";

class WhereParsedTree {
    constructor(query) {
        this.columns = [];
        this.operators = [];
        this.parsed = 1;

        try {
            const parser = new Parser();
            query = prepareQueryForParsing(query);
            this.fullParsedTree = parser.astify(query);
        } catch (error) {
            console.log('[TRACE] Unable to parse WHERE clause.');
            this.parsed = 0;
            return;
        }

        this.clauseWhere = listwrap(this.fullParsedTree.where || []);
        this.extractColumns(this.clauseWhere, this.columns, 1);
        this.extractOperators(this.clauseWhere, this.operators, 1);
    }

    extractColumns(currentList, foundColumns, n) {
        currentList.forEach(o => {
            if (o.and) {
                this.extractColumns(listwrap(o.and), foundColumns, n + 1);
            } else if (o.or) {
                this.extractColumns(listwrap(o.or), foundColumns, n + 1);
            } else {
                ['>', '>=', '<', '<=', 'between', '=', 'like', 'in', '!=', '<>'].forEach(operator => {
                    if (o["operator"] && !foundColumns.includes(o["operator"].toLowerCase())) {
                        if (typeof o["operator"] === 'string') {
                            foundColumns.push(o["operator"].toLowerCase());
                        } else {
                            console.log(`[TRACE] '${operator}' value is not a string.`);
                        }
                    }
                });
            }
        });
    }

    extractOperators(currentList, foundOperators, n) {
        currentList.forEach(o => {
            if (o.and) {
                this.extractColumns(listwrap(o.and), foundOperators, n + 1);
            } else if (o.or) {
                this.extractColumns(listwrap(o.or), foundOperators, n + 1);
            } else {
                ['gt', 'gte', 'lt', 'lte', 'between', 'eq', 'like', 'in', 'neq'].forEach(operator => {
                    if (o[operator] && !foundOperators.includes(operator)) {
                        foundOperators.push(operator);
                    }
                });
            }
        });
    }
}

export default WhereParsedTree;
