from TSqlParserLexer import FromParsedTree, WhereParsedTree, GroupByParsedTree, HavingParsedTree, SelectParsedTree, OrderByParsedTree, Utils
from exception_manager import print_exceptions, clear_exceptions
from contextlib import redirect_stdout
import json
import functools
from dotenv import load_dotenv
from pathlib import Path
import os
import io

dotenv_path = Path('.env')
load_dotenv(dotenv_path=dotenv_path)

def conditional_stdout_redirect(func):
    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        should_redirect = os.environ.get('DEBUG', 'false').lower() in ('true', '1', 't')
        if not should_redirect:
            with io.StringIO() as buf, redirect_stdout(buf):
                result = func(*args, **kwargs)
        else:
            result = func(*args, **kwargs)
        return result
    return wrapper

class IgnorePrivateFieldsEncoder(json.JSONEncoder):
    def default(self, o):
        data = {k: v for k, v in o.__dict__.items() if not k.startswith('_')}
        return data

@conditional_stdout_redirect
def get_from_parserd_tree(string, _subquery=False):
        from_string = FromParsedTree.FromParsedTree(string, _subquery=_subquery)
        return json.dumps(from_string, cls=IgnorePrivateFieldsEncoder)

@conditional_stdout_redirect
def get_where_parserd_tree(string, _subquery=False):
        where_string = WhereParsedTree.WhereParsedTree(string, _subquery=_subquery)
        return json.dumps(where_string, cls=IgnorePrivateFieldsEncoder)

@conditional_stdout_redirect
def get_group_parserd_tree(string, from_parsed_tree, _subquery=False):
        _from_string = FromParsedTree.FromParsedTree(from_parsed_tree, _subquery=_subquery)
        group_string = GroupByParsedTree.GroupByParsedTree(string, _from_string, _subquery=_subquery)
        return json.dumps(group_string, cls=IgnorePrivateFieldsEncoder)

@conditional_stdout_redirect
def get_select_parserd_tree(string, _subquery=False):
        select_string = SelectParsedTree.SelectParsedTree(string, _subquery=_subquery)
        return json.dumps(select_string, cls=IgnorePrivateFieldsEncoder)

@conditional_stdout_redirect
def get_order_parserd_tree(string, _subquery=False):
        order_string = OrderByParsedTree.OrderByParsedTree(string, _subquery=_subquery)
        return json.dumps(order_string, cls=IgnorePrivateFieldsEncoder)

@conditional_stdout_redirect
def get_having_parserd_tree(string, _subquery=False):
        having_string = HavingParsedTree.HavingParsedTree(string, _subquery=_subquery)
        return json.dumps(having_string, cls=IgnorePrivateFieldsEncoder)

def get_exceptions():
    return json.dumps(print_exceptions(), cls=IgnorePrivateFieldsEncoder)

def clear_all_exceptions():
    clear_exceptions()