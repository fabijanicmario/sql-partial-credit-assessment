import fs from "fs";

function readConfigJson(configJsonPath) {
  const configTaskContentRaw = fs.readFileSync(configJsonPath, "utf8");

  if (!configTaskContentRaw.trim()) {
    throw new Error(`Config JSON file is empty: ${configJsonPath}`);
  }

  return JSON.parse(configTaskContentRaw);
}

export default function prepareConfig(_sqlQueryTeacher, _sqlQueryStudent, _taskcode, _maxPoints, _engineid, _configJsonPath) {
  let preparedObject = {};

  // Replace every new line with a space
  // _sqlQueryTeacher = _sqlQueryTeacher.replace(/\n/g, " ");
  // _sqlQueryStudent = _sqlQueryStudent.replace(/\n/g, " ");

  try {

    // PREPARE OBJECT
    preparedObject.dataFilesContent = {
      "test_pg_solution.sql": "-- Zadatak\n" + _sqlQueryStudent,
    };
    preparedObject.configTask = readConfigJson(_configJsonPath);

    // MODIFY CONFIG TASK
    preparedObject.configTask[0]['GENERAL_SETTINGS']['task_code'] = "Zadatak";
    preparedObject.configTask[0]['GENERAL_SETTINGS']['correct_answer'] = _sqlQueryTeacher;
    preparedObject.configTask[0]['GENERAL_SETTINGS']['max_points'] = parseInt(_maxPoints);

    if(_engineid == 1) {
      preparedObject.configTask[0]['GENERAL_SETTINGS']['engine'] = "postgresql";
      preparedObject.configTask[0]['GENERAL_SETTINGS']['schema'] = "public";
      preparedObject.configTask[0]['GENERAL_SETTINGS']['database'] = "streamflix_v2";
    } else {
      preparedObject.configTask[0]['GENERAL_SETTINGS']['engine'] = "mssql";
      preparedObject.configTask[0]['GENERAL_SETTINGS']['schema'] = "dbo";
      preparedObject.configTask[0]['GENERAL_SETTINGS']['database'] = "AdventureWorksOBP";
    }

    if(preparedObject.configTask[0]['GENERAL_SETTINGS']['analysis'] == 1) {
      const dms = preparedObject.configTask[0]['DYNAMIC_METHOD_SETTINGS'];
      if (!dms) throw new Error(`DYNAMIC_METHOD_SETTINGS missing in config: ${_configJsonPath}`);
      if (dms['wrong_number_of_rows']) dms['wrong_number_of_rows'].status = 'on';
      if (dms['wrong_rows']) dms['wrong_rows'].status = 'on';
      if (dms['wrong_columns']) dms['wrong_columns'].status = 'off';
      if (dms['partial_correct_columns']) dms['partial_correct_columns'].status = 'off';
      if (dms['wrong_order_columns']) dms['wrong_order_columns'].status = 'off';
      if (dms['wrong_order_rows']) dms['wrong_order_rows'].status = 'off';
    }

    return preparedObject;
  } catch (error) {
    console.error("Error reading or validating files:", error.message);
    throw error;
  }
}