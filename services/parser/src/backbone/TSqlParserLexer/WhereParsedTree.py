import mo_parsing.exceptions
from mo_sql_parsing import parse
from exception_manager import add_exception
from TSqlParserLexer import Utils

class WhereParsedTree:
    def __init__(self, query, _subquery=False):
        self.parsed = 1
        self.no_of_subqueries = 0  # Initialize the counter for subqueries
        self.original_query = query
        self.full_parsed_tree = None
        
        try:
            # Check if query is already a dictionary (pre-parsed)
            if isinstance(query, dict):
                self.full_parsed_tree = query
            elif not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            elif 'where' not in query:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
        except mo_parsing.exceptions.ParseException as e:
            print('[TRACE] Unable to parse WHERE clause.')
            self.parsed = 0
            add_exception(e.message)
            return e
        except TypeError as e:
            print(f'[TRACE] Type error while parsing WHERE clause: {e}')
            self.parsed = 0
            add_exception(str(e))
            return e
            
        self.clause_where = Utils.listwrap(self.full_parsed_tree['where'] if 'where' in self.full_parsed_tree else [])
        self.columns = []
        self.subqueries = []
        self.extract_columns(self.clause_where, self.columns, 1)
        self.operators = []
        self.extract_operators(self.clause_where, self.operators, 1)
        
        for c in self.clause_where:
            self.process_subqueries(c)

    def process_subqueries(self, data, parent_key=None):
        """Process subqueries in the WHERE clause"""
        if not data:  # Handle None or empty data
            return
            
        if isinstance(data, dict):
            # If we detect a 'select' directly within this dictionary, it means we are looking at a complete subquery.
            if 'select' in data:
                try:
                    # Always pass the dictionary directly for subqueries to avoid string conversion issues
                    subquery = WhereParsedTree(data, _subquery=True)
                    self.subqueries.append(subquery)
                    self.no_of_subqueries += 1
                except Exception as e:
                    print(f'[TRACE] Error processing subquery: {e}')
            else:
                # Otherwise, continue to recursively search for subqueries within each value.
                for key, value in data.items():
                    self.process_subqueries(value, parent_key=key)
        elif isinstance(data, list):
            for item in data:
                self.process_subqueries(item)

    def replace_select_with_subquery(self, obj):
        """Replace SELECT statements with placeholders for subqueries"""
        if not obj:  # Handle None or empty obj
            return obj
            
        if isinstance(obj, dict):
            new_dict = {}
            for key, value in obj.items():
                if key == 'select':
                    # Instead of modifying the original, return a placeholder
                    return ""  # Replace with your subquery placeholder
                else:
                    new_dict[key] = self.replace_select_with_subquery(value)
            return new_dict
        elif isinstance(obj, list):
            return [self.replace_select_with_subquery(item) for item in obj]
        else:
            # Return the object as is if it's not a dict or list
            return obj

    def is_value_iterable_and_contains(self, value, search_term):
        """Helper method to safely check if a value contains a search term"""
        if isinstance(value, (str, list, dict, set, tuple)):
            try:
                return search_term in value
            except (TypeError, ValueError):
                return False
        return False

    def extract_columns(self, current_list, found_columns, n, inside_subquery=False):
        """Extract column names from the WHERE clause"""
        if not current_list:  # Handle empty lists
            return
            
        current_list = self.replace_select_with_subquery(current_list)
        for o in current_list:
            if isinstance(o, dict):
                for key, value in o.items():
                    # Safely check if 'select' is in value
                    has_select_in_value = self.is_value_iterable_and_contains(value, 'select')
                    current_inside_subquery = inside_subquery or key == 'select' or has_select_in_value
                    
                    if key in ['and', 'or']:
                        self.extract_columns(Utils.listwrap(value), found_columns, n + 1, current_inside_subquery)
                    elif key in ['gt', 'gte', 'lt', 'lte', 'between', 'eq', 'like', 'in', 'neq', 'nin']:
                        if isinstance(value, list):
                            for v in value:
                                if isinstance(v, dict):
                                    if 'literal' in v:
                                        # Skip processing this dictionary since it's a 'literal' definition
                                        continue
                                    else:
                                        self.extract_columns([v], found_columns, n + 1, current_inside_subquery)
                                elif isinstance(v, str) and v.strip().lower() not in found_columns and v.strip():
                                    found_columns.append(v.strip().lower())
                        elif isinstance(value, dict) and 'literal' in value:
                            # This is a dictionary marked as 'literal'; skip it to avoid adding its contents
                            continue
                        # Handle numeric and other non-dict, non-list values
                        elif not isinstance(value, (dict, list)):
                            continue  # Skip non-dict, non-list, non-string values
                    elif (key == 'exists' or key == "noexists") and not current_inside_subquery:
                        if isinstance(value, str) and value.strip().lower() not in found_columns and value.strip():
                            found_columns.append(value.strip().lower())
                    elif key == 'from':
                        # Explicitly skip processing 'from' as it denotes table names, not columns
                        continue
                    else:
                        if key == 'literal':
                            # We're directly inside a 'literal'; skip adding its content
                            continue
                        if isinstance(value, list) and not current_inside_subquery:
                            for v in value:
                                if isinstance(v, dict):
                                    self.extract_columns([v], found_columns, n + 1, current_inside_subquery)
                                elif isinstance(v, str) and v.strip().lower() not in found_columns and v.strip():
                                    found_columns.append(v.strip().lower())
                        elif isinstance(value, dict):
                            self.extract_columns([value], found_columns, n + 1, current_inside_subquery)
                        elif isinstance(value, str) and value.strip().lower() not in found_columns and value.strip() and key != 'literal':
                            if not current_inside_subquery:
                                found_columns.append(value.strip().lower())
                        # Skip non-dict, non-list, non-string values (like integers)

    def extract_operators(self, current_list, found_operators, n):
        """Extract operators from the WHERE clause"""
        if not current_list:  # Handle empty lists
            return
            
        for o in current_list:
            if not isinstance(o, dict):
                continue  # Skip if not a dictionary
                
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