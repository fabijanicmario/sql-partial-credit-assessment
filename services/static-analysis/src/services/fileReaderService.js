import fs from "fs";

function readConfigJson(configJsonPath) {
  const configTaskContentRaw = fs.readFileSync(configJsonPath, "utf8");

  if (!configTaskContentRaw.trim()) {
    throw new Error(`Config JSON file is empty: ${configJsonPath}`);
  }

  return JSON.parse(configTaskContentRaw);
}

export default function prepareConfig(_sqlQueryTeacher, _sqlQueryStudent, _taskcode, _maxPoints, _configJsonPath) {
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

    return preparedObject;
  } catch (error) {
    console.error("Error reading or validating files:", error.message);
    throw error;
  }
}
