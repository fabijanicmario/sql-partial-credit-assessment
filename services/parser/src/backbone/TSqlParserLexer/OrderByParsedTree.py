import mo_parsing.exceptions
from mo_sql_parsing import parse
from exception_manager import add_exception
from TSqlParserLexer import Utils


class OrderByParsedTree:
    # def __init__(self, query, from_parsed_tree):  # unused from_parsed_tree parameter
    def __init__(self, query, _subquery=False):
        self.parsed = 1
        try:
            if not _subquery:
                query = Utils.prepare_query_for_parsing(query)
                self.full_parsed_tree = parse(query)
            else:
                self.full_parsed_tree = query
        except mo_parsing.exceptions.ParseException as e:
            self.parsed = 0
            add_exception(e.message)
            print('[TRACE] Unable to parse ORDER BY clause')
            return e

        self.clause_orderby = Utils.listwrap(
            self.full_parsed_tree['orderby'] if 'orderby' in self.full_parsed_tree else [])
        # print(self.clause_orderby)

        self.columns = [x['value'] for x in self.clause_orderby]



