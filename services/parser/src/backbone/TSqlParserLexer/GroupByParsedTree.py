import mo_parsing.exceptions
from mo_sql_parsing import parse
from TSqlParserLexer import Utils, FromParsedTree
from exception_manager import add_exception

class GroupByParsedTree:
    def __init__(self, query, from_parsed_tree, _subquery=False):
        self.parsed = 1  # Default to successfully parsed
        self.full_parsed_tree = None
        
        try:
            if not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
        except mo_parsing.exceptions.ParseException as e:
            print('[TRACE] Unable to parse GROUP BY section.')
            self.clause_groupby = []
            self.conditions = []
            self.clause_having = []
            self.aggregates = []
            self.parsed = 0
            add_exception(e.message)
            return e
            
        # Extract GROUP BY clause
        self.clause_groupby = Utils.listwrap(
            self.full_parsed_tree['groupby'] if 'groupby' in self.full_parsed_tree else [])
            
        # Extract conditions from GROUP BY clause
        self.conditions = self.extract_conditions(self.clause_groupby, from_parsed_tree)
        
        # Extract HAVING clause
        self.clause_having = Utils.listwrap(
            self.full_parsed_tree['having'] if 'having' in self.full_parsed_tree else [])
            
        # Extract aggregates from HAVING clause
        self.aggregates = []
        self.extract_aggregates(self.clause_having, self.aggregates, 1)
        self.aggregates = sorted(self.aggregates)

    def extract_aggregates(self, current_list, found_aggregates, n):
        """Extract aggregate functions from the HAVING clause"""
        if not current_list:  # Handle empty lists
            return
            
        for o in current_list:
            if not isinstance(o, dict):
                continue  # Skip non-dictionary items
                
            if 'and' in o:
                self.extract_aggregates(Utils.listwrap(o['and']), found_aggregates, n + 1)
            elif 'or' in o:
                self.extract_aggregates(Utils.listwrap(o['or']), found_aggregates, n + 1)
            else:
                try:
                    key = list(o.keys())[0]
                    if not o[key]:  # Check if the value is empty
                        continue
                        
                    fo = o[key][0]
                    # Check if fo is a dictionary
                    if isinstance(fo, dict) and fo:  # Ensure fo is not empty
                        agg_function = list(fo.keys())[0]
                        if agg_function and agg_function not in found_aggregates:
                            found_aggregates.append(agg_function)
                except (IndexError, KeyError, TypeError) as e:
                    print(f"[TRACE] Error extracting aggregate: {e}")
                    continue  # Skip this item on error

    @staticmethod
    def safe_normalize(value, from_parsed_tree):
        """
        Safely normalize a value that might be of any type
        Returns the normalized value or the original if normalization fails
        """
        if value is None:
            return None
            
        # Handle strings
        if isinstance(value, str):
            try:
                normalized = from_parsed_tree.normalize([value.lower()])
                return normalized[0] if normalized else value
            except (AttributeError, IndexError, TypeError) as e:
                print(f"[TRACE] Error normalizing string value: {e}")
                return value
                
        # Handle lists
        elif isinstance(value, list):
            try:
                # Process each item in the list
                results = []
                for item in value:
                    if isinstance(item, str):
                        norm = from_parsed_tree.normalize([item.lower()])
                        results.append(norm[0] if norm else item)
                    else:
                        # Recursively handle non-string items
                        results.append(GroupByParsedTree.safe_normalize(item, from_parsed_tree))
                return results
            except Exception as e:
                print(f"[TRACE] Error normalizing list value: {e}")
                return value
                
        # Handle dictionaries
        elif isinstance(value, dict):
            try:
                result = {}
                for k, v in value.items():
                    result[k] = GroupByParsedTree.safe_normalize(v, from_parsed_tree)
                return result
            except Exception as e:
                print(f"[TRACE] Error normalizing dict value: {e}")
                return value
                
        # For other types, convert to string and try to normalize
        else:
            try:
                str_value = str(value)
                normalized = from_parsed_tree.normalize([str_value.lower()])
                return normalized[0] if normalized else str_value
            except Exception as e:
                print(f"[TRACE] Error normalizing value of type {type(value)}: {e}")
                return value

    @staticmethod
    def extract_conditions(clause, from_parsed_tree):
        """
        Extract and normalize conditions from the GROUP BY clause
        Handles various data types safely
        """
        conditions = []
        
        if not clause:  # Handle empty clause
            return conditions
            
        for c in clause:
            if not isinstance(c, dict) or 'value' not in c:
                print(f"[TRACE] Unexpected GROUP BY clause format: {c}")
                continue  # Skip items without 'value' key
                
            original_value = c['value']
            
            # Handle string values
            if isinstance(original_value, str):
                try:
                    normalized = GroupByParsedTree.safe_normalize(original_value, from_parsed_tree)
                    conditions.append({'none': normalized})
                except Exception as e:
                    print(f"[TRACE] Error processing string value in GROUP BY: {e}")
                    conditions.append({'none': original_value})  # Use original as fallback
                    
            # Handle dictionary values
            elif isinstance(original_value, dict):
                try:
                    for k, v in original_value.items():
                        normalized = GroupByParsedTree.safe_normalize(v, from_parsed_tree)
                        conditions.append({k: normalized})
                except Exception as e:
                    print(f"[TRACE] Error processing dictionary value in GROUP BY: {e}")
                    conditions.append(original_value)  # Use original as fallback
                    
            # Handle list values
            elif isinstance(original_value, list):
                try:
                    normalized = GroupByParsedTree.safe_normalize(original_value, from_parsed_tree)
                    conditions.append({'none': normalized})
                except Exception as e:
                    print(f"[TRACE] Error processing list value in GROUP BY: {e}")
                    conditions.append({'none': original_value})
                    
            # Handle other types
            else:
                try:
                    # Convert to string and try to normalize
                    str_value = str(original_value)
                    normalized = GroupByParsedTree.safe_normalize(str_value, from_parsed_tree)
                    conditions.append({'none': normalized})
                except Exception as e:
                    print(f"[TRACE] Error processing value of type {type(original_value)} in GROUP BY: {e}")
                    conditions.append({'none': original_value})
                    
        return conditions