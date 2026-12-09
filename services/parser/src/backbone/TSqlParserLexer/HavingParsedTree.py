import mo_parsing.exceptions
from mo_sql_parsing import parse
from TSqlParserLexer import Utils
from exception_manager import add_exception

class HavingParsedTree:
    def __init__(self, query, _subquery=False):
        self.aggregate_functions = ['avg', 'count', 'sum', 'min', 'max']
        self.parsed = 1
        self.no_of_subqueries = 0  # Initialize the counter for subqueries
        self.original_query = query
        try:
            if not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
        except mo_parsing.exceptions.ParseException as e:
            print('[TRACE] Unable to parse HAVING clause.')
            self.parsed = 0
            add_exception(e.message)
            return e

        self.clause_having = Utils.listwrap(self.full_parsed_tree['having'] if 'having' in self.full_parsed_tree else [])
        self.columns = []
        self.extract_columns(self.clause_having, self.columns, 1)
        self.operators = []
        self.extract_operators(self.clause_having, self.operators, 1)
        self.columns_type = {}
        self.subqueries = []

        for c in self.clause_having:
           self.process_subqueries(c)

    def process_subqueries(self, data, parent_key=None):
        if isinstance(data, dict):
            # If we detect a 'select' directly within this dictionary, it means we are looking at a complete subquery.
            if 'select' in data:
                # Assuming this is a complete subquery, so process it as such.
                if 'natural' in (Utils.unprepare_query(data)).lower():
                    subquery = HavingParsedTree(data, _subquery=True)
                else:
                    subquery = HavingParsedTree(Utils.unprepare_query(data))
                self.subqueries.append(subquery)
                self.no_of_subqueries += 1
            else:
                # Otherwise, continue to recursively search for subqueries within each value.
                for key, value in data.items():
                    self.process_subqueries(value, parent_key=key)
        elif isinstance(data, list):
            for item in data:
                self.process_subqueries(item)

    def extract_columns(self, current_list, found_columns, n):
        for o in current_list:
            if isinstance(o, dict):
                for key, value in o.items():
                    if key in ['and', 'or']:  # Handle logical operators by recursion
                        self.extract_columns(Utils.listwrap(value), found_columns, n + 1)
                    elif key in ['gt', 'gte', 'lt', 'lte', 'between', 'eq', 'like', 'in', 'neq', 'nin']:
                        # Handle binary operators
                        if isinstance(value, list):
                            for v in value:
                                if isinstance(v, str) and v.lower() not in found_columns:
                                    found_columns.append(v.lower())
                                elif isinstance(v, dict):
                                    # If the value is a dictionary, it may represent a sub-condition or function, so skip
                                    continue
                        elif isinstance(value, str) and value.lower() not in found_columns:
                            # For unary operators, directly add the column if it's a string
                            found_columns.append(value.lower())

    def extract_operators(self, current_list, found_operators, n):
            for o in current_list:
                if 'and' in o:
                    self.extract_operators(Utils.listwrap(o['and']), found_operators, n + 1)
                elif 'or' in o:
                    self.extract_operators(Utils.listwrap(o['or']), found_operators, n + 1)
                elif 'gt' in o:
                    if 'gt' not in found_operators:
                        found_operators.append('gt')
                elif 'gte' in o:
                    if 'gte' not in found_operators:
                        found_operators.append('gte')
                elif 'lt' in o:
                    if 'lt' not in found_operators:
                        found_operators.append('lt')
                elif 'lte' in o:
                    if 'lte' not in found_operators:
                        found_operators.append('lte')
                elif 'between' in o:
                    if 'between' not in found_operators:
                        found_operators.append('between')
                elif 'eq' in o:
                    if 'eq' not in found_operators:
                        found_operators.append('eq')
                elif 'like' in o:
                    if 'like' not in found_operators:
                        found_operators.append('like')
                elif 'in' in o:
                    if 'in' not in found_operators:
                        found_operators.append('in')
                elif 'neq' in o:
                    if 'neq' not in found_operators:
                        found_operators.append('neq')
                elif 'nin' in o:
                    if 'nin' not in found_operators:
                        found_operators.append('nin')
