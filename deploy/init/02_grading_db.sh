#!/bin/bash
# Creates the grading database (assignments, submissions, teacher scores, LLM results).
# With LOAD_SAMPLE_DATA=1 a few invented rows are added (examples/sample_data/grading_db_sample_rows.sql).
set -e
PSQL="psql -v ON_ERROR_STOP=1 --username $POSTGRES_USER"
$PSQL -c "CREATE DATABASE grader;"
$PSQL --dbname grader -f /schemas/grading_db_schema_postgresql.sql
if [ "${LOAD_SAMPLE_DATA:-0}" = "1" ]; then
  $PSQL --dbname grader -f /samples/grading_db_sample_rows.sql
fi
