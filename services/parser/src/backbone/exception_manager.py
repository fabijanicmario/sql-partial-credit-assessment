# Global list to store exceptions
exceptions_list = []

def add_exception(e):
    global exceptions_list
    exceptions_list.append(e)

def print_exceptions():
    unique_exceptions = set(str(e) for e in exceptions_list)
    return list(unique_exceptions)

def clear_exceptions():
    global exceptions_list
    exceptions_list = []