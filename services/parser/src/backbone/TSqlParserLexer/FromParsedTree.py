import mo_parsing.exceptions
from mo_sql_parsing import parse
from TSqlParserLexer import Utils
from exception_manager import add_exception

class FromParsedTree:
    """
    A class used to get the table names of a SELECT query which are used in the FROM clause.
    """
    def __init__(self, query, _subquery=False):
        """
        Parameters:
            :param query: TSQL query string or parsed dictionary
            :param _subquery: Flag indicating if this is a subquery
        """
        self.subqueries = []
        self.original_query = query
        self.no_of_subqueries = 0
        self.parsed = 1  # Default to success
        
        # Define join type options
        self.inner_join_options = ['join', 'inner join']
        self.left_join_options = ['left join', 'left outer join']
        self.right_join_options = ['right join', 'right outer join']
        self.full_join_options = ['full join', 'full outer join']
        self.natural_join_options = ['natural', 'natural join']
        self.cross_join_options = ['cross join']
        
        self.all_join_options = (
            self.inner_join_options +
            self.left_join_options +
            self.right_join_options +
            self.full_join_options +
            self.natural_join_options +
            self.cross_join_options
        )
        
        # Initialize empty structures in case parsing fails
        self.full_parsed_tree = {}
        self.clause_from = []
        self.tables = {}
        self.predicates = []
        
        try:
            # Handle different input types
            if isinstance(query, dict):
                self.full_parsed_tree = query
            elif not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            elif 'from' not in query:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
                
            # Extract FROM clause
            self.clause_from = Utils.listwrap(self.full_parsed_tree.get('from', []))
            
            # Extract tables and predicates
            self.tables = self.extract_tables()
            self.predicates = self.extract_predicates()
            
        except mo_parsing.exceptions.ParseException as e:
            print('[TRACE] Unable to parse FROM section of the student answer.')
            add_exception(e.message)
            print(e.message)
            self.parsed = 0
            # Do NOT return the exception - that's causing the error
    
    def type_of_join(self, join_dict):
        """
        Checks if the provided JOIN type exists in all_join_options.
        :param join_dict: Dictionary potentially containing join type keys
        :return: JOIN type string or None
        """
        if not isinstance(join_dict, dict):
            return None
            
        for key in join_dict:
            if key in self.all_join_options:
                return key
        return None
    
    def kind_of_join(self, join_type):
        """
        Checks whether the provided JOIN type exists in any of the JOIN type collections.
        Used to simplify longer join types to their shorter counterpart (e.g. LEFT OUTER to just LEFT).
        :param join_type: JOIN type string
        :return: JOIN type string or None
        """
        if join_type in self.inner_join_options:
            return 'inner'
        if join_type in self.left_join_options:
            return 'left'
        if join_type in self.right_join_options:
            return 'right'
        if join_type in self.full_join_options:
            return 'full'
        if join_type in self.natural_join_options:
            return 'natural'
        if join_type in self.cross_join_options:
            return 'cross'
        return None
    
    def extract_tables(self):
        """
        Used to extract table names from the FROM clause. Shows all relations used in the query.
        :return: Dictionary containing aliases and table names
        """
        tables = {}
        
        # Handle recursion prevention - track processed entries
        processed_entries = set()
        
        for join_entry in self.clause_from:
            # Avoid processing the same entry twice to prevent infinite recursion
            entry_hash = str(join_entry)
            if entry_hash in processed_entries:
                continue
            processed_entries.add(entry_hash)
            
            table, alias = self._extract_table_name_alias(join_entry)
            
            # Handle subqueries in FROM clause
            if table is not None and not isinstance(table, str):
                try:
                    # For subqueries, use the existing dictionary rather than reparsing
                    if isinstance(join_entry, dict) and 'value' in join_entry and isinstance(join_entry['value'], dict):
                        subquery = FromParsedTree(join_entry['value'], _subquery=True)
                    else:
                        # Fallback if value isn't a dictionary - try unprepare_query
                        # This might fail if join_entry isn't the right structure
                        unprepared = Utils.unprepare_query(join_entry)
                        subquery = FromParsedTree(unprepared, _subquery=True)
                        
                    self.subqueries.append(subquery)
                    self.no_of_subqueries += 1
                    
                    # If we have an alias, add it as a derived table
                    if alias and isinstance(alias, str):
                        tables[alias.lower()] = f"DERIVED_{self.no_of_subqueries}"
                except Exception as e:
                    print(f"[TRACE] Error processing subquery in FROM: {e}")
                continue
            
            # Add table and alias to our mapping
            if table and alias and isinstance(table, str) and isinstance(alias, str):
                tables[alias.lower()] = table.lower()
                
        return tables
    
    def _extract_table_name_alias(self, o):
        """
        Extract table name and alias from a FROM clause entry
        :param o: FROM clause entry
        :return: (table_name, alias) tuple
        """
        t = None
        a = None
        
        if isinstance(o, str):
            # Case a) Direct table name
            a = t = o
        elif isinstance(o, dict):
            if 'value' in o:  # Case b) Table with alias or explicit value/name pairing
                t = o['value']
                a = o.get('name', t)
            else:
                # Case c) Handling joins, including NATURAL JOIN
                join_type = self.type_of_join(o)
                if join_type is None:
                    # Unrecognized join or structure
                    print('[TRACE] Unrecognized join or structure in FROM clause.')
                    return None, None
                
                # Handle various join types
                if join_type in self.all_join_options:
                    join_obj = o.get(join_type)
                    if isinstance(join_obj, dict):
                        # Handling join objects as dictionaries
                        t = join_obj.get('value')
                        a = join_obj.get('name', t)
                    elif isinstance(join_obj, str):
                        # Direct string value for join (simpler case)
                        t = a = join_obj
                    else:
                        # Handling for unexpected structures
                        print(f'[TRACE] Unexpected join structure: {join_obj}')
                        return None, None
                else:
                    # Fallback for unrecognized structures
                    print(f'[TRACE] Join type recognized, but structure unexpected: {join_type}')
                    return None, None
                    
        return t, a
    
    def extract_predicates(self):
        """
        Extract JOIN predicates from the FROM clause
        :return: List of predicate dictionaries
        """
        predicates = []
        
        for join_entry in self.clause_from:
            p = self._extract_predicate(join_entry)
            if p is not None:
                # Standardize join direction - convert right joins to left joins
                if p['join_type'] == 'right':
                    tmp = p['table_from']
                    p['table_from'] = p['table_to']
                    p['table_to'] = tmp
                    p['join_type'] = 'left'
                
                # Sort tables alphabetically for inner joins
                if p['join_type'] == 'inner' and p['table_from'] > p['table_to']:
                    tmp = p['table_from']
                    p['table_from'] = p['table_to']
                    p['table_to'] = tmp
                
                # Sort columns alphabetically (since we're dealing with equi-joins)
                if p['column_from'] > p['column_to']:
                    tmp = p['column_from']
                    p['column_from'] = p['column_to']
                    p['column_to'] = tmp
                
                predicates.append(p)
                
        return predicates
    
    def _extract_predicate(self, o):
        """
        Extract JOIN predicates from a single FROM clause entry
        :param o: FROM clause entry
        :return: Predicate dictionary or None
        """
        if not isinstance(o, dict):
            return None
            
        join_type_str = self.type_of_join(o)
        if not join_type_str:
            return None
            
        # Get standardized join type
        join_type = self.kind_of_join(join_type_str)
        
        # Skip natural joins and cross joins as they don't use 'on' clauses
        if join_type in ['natural', 'cross']:
            return None
            
        # Check for ON clause
        if 'on' not in o:
            return None
            
        on_obj = o['on']
        if 'eq' not in on_obj:
            print('Only equi-joins are supported')
            return None
            
        eq_obj = on_obj['eq']
        if not isinstance(eq_obj, list) or len(eq_obj) != 2:
            print('Only two tables can be part of an equi-join')
            return None
            
        # Parse the join columns
        try:
            parts_a = eq_obj[0].split(".")
            parts_b = eq_obj[1].split(".")
            
            if len(parts_a) != 2 or len(parts_b) != 2:
                print('When joining, you must use table aliases or table names; column names alone are not allowed')
                return None
                
            # Create the predicate dictionary
            table_a_alias = parts_a[0].lower()
            table_b_alias = parts_b[0].lower()
            
            # Verify aliases exist in our tables dictionary
            if table_a_alias not in self.tables or table_b_alias not in self.tables:
                print(f'[TRACE] FROM section: Invalid tables. Available: {self.tables.keys()}, Requested: {table_a_alias}, {table_b_alias}')
                return None
                
            return {
                'table_from': self.tables[table_a_alias],
                'table_to': self.tables[table_b_alias],
                'column_from': parts_a[1].lower(),
                'column_to': parts_b[1].lower(),
                'join_type': join_type,
                'join_type_original': join_type_str
            }
        except (KeyError, IndexError, AttributeError) as e:
            print(f'[TRACE] Error extracting predicate: {e}')
            return None
    
    def normalize(self, column_list):
        """
        Normalize column references with table names/aliases
        :param column_list: List of column references
        :return: List of normalized column references
        """
        if not column_list:
            return []
            
        retval = []
        
        for c in column_list:
            if not isinstance(c, str):
                continue
                
            tables_in_from = c.split('.')
            
            if len(tables_in_from) == 1:
                # No table specified, use the only table if there's just one
                if len(self.tables) == 1:
                    table_name = next(iter(self.tables.values()))
                    retval.append(f"{table_name}.{c}")
                else:
                    print(f'[TRACE] Column {c} has no alias, but FROM contains several tables.')
            elif len(tables_in_from) == 2:
                # Table and column specified
                table_alias = tables_in_from[0].lower()
                if table_alias in self.tables:
                    table_name = self.tables[table_alias]
                    retval.append(f"{table_name}.{tables_in_from[1]}")
                else:
                    print(f'[ERROR] Key {table_alias} does not exist in tables: {self.tables}')
            else:
                print(f'[TRACE] Too many parts in column reference: {c}')
                
        return retval
    
    def first_table(self):
        """
        Get the first table in the FROM clause
        :return: First table name or None
        """
        if self.tables:
            try:
                return next(iter(self.tables.values()))
            except (AttributeError, StopIteration):
                return None
        return None