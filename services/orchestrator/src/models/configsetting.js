const STATUS = "status";
const DEDUCT = "deduct";
const HARD_STOP = "hard_stop";
const NUM = "num";
const SPECIFIC_JOIN = "specific_join";
const SPECIFIC_OPERATOR = "specific_operator";
const SUBQUERIES_REQUIRED = "subqueries_required";

export default class ConfigSetting {
  /**
   * Represents a setting for a specific task requirement. Instances of this class are serialized to JSON and saved
   * in JSON configuration files.
   *
   * @param {string} status - Determines whether grading for the setting is enabled or disabled.
   * @param {number} deduct - Number of points to deduct if the requirements for this setting are met.
   * @param {string} hard_stop - Determines whether to hard stop grading after this setting is triggered.
   * @param {number} [num] - Integer value for setting numeric conditions for tasks (e.g. number of required subqueries,
   *                    number of maximum allowed joins, etc.)
   * @param {string} [specific_join] - T-SQL join type that needs to be used in the task of this setting.
   * @param {string} [specific_operator] - T-SQL operator that needs to be used in the task of this setting.
   */
  constructor(
    status,
    deduct,
    hard_stop,
    num = null,
    specific_join = null,
    specific_operator = null
  ) {
    this.status = status;
    this.deduct = deduct;
    this.hard_stop = hard_stop;
    this.num = num !== null ? parseInt(num) : null;
    this.specific_join = specific_join;
    this.specific_operator = specific_operator;
  }

  /**
   * Creates a new instance of ConfigSetting from an object.
   *
   * @param {Object} configDict - The source object.
   * @returns {ConfigSetting} The new instance of ConfigSetting.
   */
  static fromDict(configDict) {
    if (!configDict || typeof configDict !== "object") {
      return null;
    }

    const status = configDict[STATUS] ?? null;
    const deduct = configDict[DEDUCT] ?? null;
    const hard_stop = configDict[HARD_STOP] ?? null;
    const num = configDict[NUM] ?? null;
    const specific_join = configDict[SPECIFIC_JOIN] ?? null;
    const specific_operator = configDict[SPECIFIC_OPERATOR] ?? null;

    return new ConfigSetting(
      status,
      deduct,
      hard_stop,
      num,
      specific_join,
      specific_operator
    );
  }
}
