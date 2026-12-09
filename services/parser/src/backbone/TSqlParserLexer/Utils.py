import re

import mo_parsing.exceptions
from mo_sql_parsing import parse, format


def deduct(current_percentage, section_percentage, setting):
    p = setting.deduct
    points_to_deduct = float(section_percentage * (p / 100))
    current_percentage -= points_to_deduct
    if current_percentage < 0:
        current_percentage = 0.0
    return current_percentage


def prepare_query_for_where(query, primary_key):
    try:
        query = prepare_query_for_parsing(query)
        full_parsed_tree = parse(query)
    except mo_parsing.exceptions.ParseException:
        print('Unable to parse WHERE clause.')
        return ''

    qo = {
        'select': primary_key,
        'from': full_parsed_tree['from'],
        'orderby': {'value': primary_key, 'sort': 'asc'}
    }

    if 'top' in full_parsed_tree:
        qo['top'] = full_parsed_tree['top']

    if 'where' in full_parsed_tree:
        qo['where'] = full_parsed_tree['where']

    formatted = format(qo)
    # moz library format does not work well with ANSI characters
    if '{\'literal' in formatted:
        print('[WARNING] An encoding/formatting error occurred. Manual check required.')

    return formatted


def sorter(item):
    print(item)
    if isinstance(item, str):
        return item
    if 'name' in item:
        return item['name']
    if 'value' in item:
        return item['value']


def prepare_query_for_having(query):
    try:
        query = prepare_query_for_parsing(query)
        full_parsed_tree = parse(query)
    except mo_parsing.exceptions.ParseException:
        print('[TRACE] HAVING section: Unable to parse query.')
        return ''
    # print(full_parsed_tree['select'])
    qo = {
        'select': full_parsed_tree['select'],  # sorted(full_parsed_tree['select'], key=sorter),
        'from': full_parsed_tree['from']
    }

    if 'where' in full_parsed_tree:
        qo['where'] = full_parsed_tree['where']

    if 'groupby' in full_parsed_tree:
        qo['groupby'] = full_parsed_tree['groupby']

    if 'having' in full_parsed_tree:
        qo['having'] = full_parsed_tree['having']

    order_of_selects = []
    for i in range(len(full_parsed_tree['select'])):
        order_of_selects.append({'value': i + 1, 'sort': 'asc'})

    qo['orderby']: order_of_selects
    # print(format(qo))
    return format(qo)


def listwrap(value):
    def convert(item):
        # If item is a string, convert to lowercase
        if isinstance(item, str):
            return item.lower()
        # If item is a dictionary, recursively convert its values (and nested values)
        elif isinstance(item, dict):
            return {key: convert(val) for key, val in item.items()}
        # If item is a list, apply conversion to each element in the list
        elif isinstance(item, list):
            return [convert(elem) for elem in item]
        # For any other type, return as is
        else:
            return item

    # Check if value is None, return an empty list
    if value is None:
        return []
    # Check if value is a list
    elif isinstance(value, list):
        # Iterate over elements and apply conversion
        return [convert(item) for item in value]
    # Check if value is an iterable (not a string or dictionary) to handle cases like tuples, sets
    elif hasattr(value, "__iter__") and not isinstance(value, (str, dict)):
        # Iterate over iterable and apply conversion
        return [convert(item) for item in value]
    # If value is a string or a dictionary, apply conversion directly
    else:
        return [convert(value)]
    

def compare_columns(col, columns):
    # Normalize the column name for case-insensitive comparison
    # Also, handle if the input is in dictionary format
    if isinstance(col, dict):
        col = next(iter(col.items()))[0]
    elif isinstance(col, str) and '.' in col:
        col = col.split('.', 1)[1]
    col = col.casefold()

    # Iterating over columns and checking if col is in columns
    for c in columns:
        # Normalize and compare for each column
        if isinstance(c, dict):
            c = next(iter(c.items()))[0]
        elif isinstance(c, str) and '.' in c:
            c = c.split('.', 1)[1]
        c = c.casefold()

        # Check if normalized column names match
        if c == col:
            return True  # Return True immediately when a match is found

    return False  # Return False if no match is found


def where_count_subqueries(clause):
    """
    Recursively counts how many 'SELECT' clauses a.k.a. subqueries are inside the provided WHERE clause.
    :param clause: SQL WHERE clause.
    :return: number of subqueries found.
    """
    number_of_subqueries = 0
    for predicates in clause.values():
        for predicate in predicates:
            if isinstance(predicate, dict):
                try:
                    if 'select' in predicate:
                        number_of_subqueries += 1
                        if 'where' in predicate:
                            number_of_subqueries += where_count_subqueries(predicate['where'])
                    elif 'in' in predicate:
                        for part in predicate['in']:
                            if isinstance(part, dict):
                                if 'select' in part:
                                    number_of_subqueries += 1
                                    if 'where' in part:
                                        number_of_subqueries += where_count_subqueries(part['where'])
                except TypeError:
                    print('[WARN] Unknown subquery condition.')
                    continue
    return number_of_subqueries


def select_count_subqueries(select):
    """
    Recursively counts the number of subqueries of the provided SELECT statement.
    :param select: SQL SELECT statement.
    :return: number of subqueries found.
    """
    number_of_subqueries = 0
    if isinstance(select, dict):
        if 'value' in select and isinstance(select['value'], dict):
            if 'select' in select['value']:
                number_of_subqueries += 1
                number_of_subqueries += select_count_subqueries(select['value']['select'])
    return number_of_subqueries


def prepare_query_for_parsing(query: str):
    """
    Prepares the query for parsing through moz/SqlParser, because it cannot parse certain instances.
    :param query: query to prepare for parsing.
    :return: query ready to be parsed.
    """
    if query is None:
        return None
    # Removes "as 'XY'" column naming because parsing apostrophes does not work
    query = re.sub(r'as \'.+\'', '', query, flags=re.I)
    # Removes comments made with '/* */' because they cannot be parsed
    query = re.sub(r'/\*.+\*/', '', query, flags=re.I)
    
    # Removes complicated column names
    if not 'natural' in query:
        query = re.sub(r'\+.*\'.*\'.*\+', ',', query, flags=re.I)
    
    # Removes "as [XY]" because the square brackets cannot be parsed
    query = re.sub(r'as \[.*]', '', query, flags=re.I)
    # Removes "all" after SELECT because it cannot be parsed
    query = re.sub(r'select all', 'select', query, flags=re.I)
    query = query.strip()
    return query


def get_task_codes_of_configuration_json(configs):
    task_codes = []
    for config in configs:
        task_codes.append(config['task_code'])
    return task_codes

def unprepare_query(query):
    return format(query)