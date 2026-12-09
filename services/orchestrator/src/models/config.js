import ConfigSetting from './configsetting.js'; // If ConfigSetting is in a different file

export default class Configuration {
    /**
     * A class used for loading and returning a JSON file containing the correct SQL answer and point deduction
     * instructions.
     *
     * @param {Object} config - The configuration object.
     */
    constructor(config) {
        this.task_code = config.GENERAL_SETTINGS.task_code;
        this.analysis = config.GENERAL_SETTINGS.analysis;
        this.correct_answer = config.GENERAL_SETTINGS.correct_answer;
        this.max_points = config.GENERAL_SETTINGS.max_points;
        
        this.engine = config.GENERAL_SETTINGS.engine;
        this.schema = config.GENERAL_SETTINGS.schema;
        this.database = config.GENERAL_SETTINGS.database;
        this.timestamp = config.GENERAL_SETTINGS?.timestamp;

        this.clause_points_from = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_from);
        this.clause_points_where = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_where);
        this.clause_points_groupby = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_groupby);
        this.clause_points_having = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_having);
        this.clause_points_select = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_select);
        this.clause_points_orderby = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_orderby);
        this.clause_points_data = parseFloat(config?.SQL_CLAUSES_WEIGHT?.clause_points_data);

        this.wrong_number_of_rows = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.wrong_number_of_rows);
        this.wrong_columns = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.wrong_columns);
        this.partial_correct_columns = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.partial_correct_columns);
        this.wrong_rows = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.wrong_rows);
        this.partial_correct_rows = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.partial_correct_rows);
        this.wrong_order_columns = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.wrong_order_columns);
        this.wrong_order_rows = ConfigSetting.fromDict(config?.DYNAMIC_METHOD_SETTINGS?.wrong_order_rows);

        this.from_each_missing_table = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.from_each_missing_table);
        this.from_on_wrong_part = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.from_on_wrong_part);
        this.from_each_wrong_join = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.from_each_wrong_join);
        this.from_max_joins_allowed = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.from_max_joins_allowed);
        this.from_use_specific_join = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.from_use_specific_join);
        
        this.where_wrong_rows = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_wrong_rows);
        this.where_partial_correct_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_partial_correct_column);
        this.where_use_specific_operator = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_use_specific_operator);
        this.where_missing_subquery = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_missing_subquery);
        this.where_same_value = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_same_value);
        this.where_wrong_operator = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.where_wrong_operator);
        
        this.having_wrong_rows = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_wrong_rows);
        this.having_partial_correct_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_partial_correct_column);
        this.having_use_specific_operator = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_use_specific_operator);
        this.having_missing_subquery = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_missing_subquery);
        this.having_same_value = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_same_value);
        this.having_missing_clause = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_missing_clause);
        this.having_missing_function_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_missing_function_column);
        this.having_missing_aggregate_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.having_missing_aggregate_column);

        this.groupby_not_correct = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.groupby_not_correct);
        this.groupby_partial_correct_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.groupby_partial_correct_column);

        
        this.select_missing_regular_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.select_missing_regular_column);
        this.select_missing_function_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.select_missing_function_column);
        this.select_missing_aggregate_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.select_missing_aggregate_column);
        this.select_subqueries_required = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.select_subqueries_required);
        this.orderby_each_missing_column = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.orderby_each_missing_column);
        this.orderby_each_wrong_ascdesc = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.orderby_each_wrong_ascdesc);
        this.orderby_each_wrong_column_order = ConfigSetting.fromDict(config?.STATIC_METHOD_SETTINGS?.orderby_each_wrong_column_order);
    }
}
