import mo_parsing.exceptions
from mo_sql_parsing import parse
from exception_manager import add_exception

from TSqlParserLexer import Utils


class SelectParsedTree:
    def __init__(self, query, _subquery=False):
        self.aggregate_functions = ['avg', 'count', 'sum', 'min', 'max']
        self.parsed = 1
        self.no_of_subqueries = 0
        self.original_query = query
        self.subqueries = []
        self.columns = {}

        try:
            if not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            elif 'select' not in query:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
        except mo_parsing.exceptions.ParseException as e:
            print('[TRACE] Unable to parse SELECT statement.')
            self.parsed = 0
            add_exception(e.message)
            return e


        self.clause_select = Utils.listwrap(self.full_parsed_tree.get('select', []))
        
        # If clause_select is empty, try with select_distinct
        if not self.clause_select:
            self.clause_select = Utils.listwrap(self.full_parsed_tree.get('select_distinct', []))

        self.process_select_clause(self.clause_select)

    def process_select_clause(self, select_clause):
        for index, item in enumerate(select_clause):
            if isinstance(item, dict):
                if 'value' in item and isinstance(item['value'], dict):
                    # Handle expressions/functions and subqueries
                    if 'select' in item['value']:
                        # Subquery
                        subquery = SelectParsedTree(Utils.unprepare_query(item['value']))
                        self.subqueries.append(subquery)
                        self.no_of_subqueries += 1
                    else:
                        # Function-based expressions
                        self.columns[str(index)] = self.extract_expression(item['value'])
                elif 'name' in item and isinstance(item['name'], str):
                    # Simple columns with potential alias
                    self.columns[item['name']] = item['value']
                elif 'value' in item:
                    if isinstance(item, str):
                        self.columns[item] = item
                    elif 'name' in item:
                        self.columns[item['name'].lower()] = item['value']
                    elif isinstance(item['value'], str):
                        self.columns[item['value'].lower()] = ''

            else:
                # Simple column names without any alias or functions
                self.columns[str(index)] = item

    def extract_expression(self, expression):
        # This method assumes each expression is a dictionary with one key-value pair
        if isinstance(expression, dict):
            func_name, col_name = next(iter(expression.items()))
            return {func_name: col_name}
        return expression
