#!/bin/bash
# Creates the Streamflix test databases for dynamic analysis of the FER submissions (tables only):
#   database streamflix_v2, schema public          - 25-table version (databases/streamflix_schema_postgresql.sql);
#                                                    the runners point FER tasks here
#   database streamflix,    schema streamflixdo2024 - earlier 23-table version
#                                                    (databases/streamflix_schema_exam_version_postgresql.sql)
# With LOAD_SAMPLE_DATA=1 a few invented rows are added (examples/sample_data/streamflix_sample_rows.sql).
set -e
PSQL="psql -v ON_ERROR_STOP=1 --username $POSTGRES_USER"
$PSQL -c "CREATE DATABASE streamflix_v2;" -c "CREATE DATABASE streamflix;"
$PSQL --dbname streamflix_v2 -f /schemas/streamflix_schema_postgresql.sql
$PSQL --dbname streamflix -c "CREATE SCHEMA streamflixdo2024;"
{ echo "SET search_path TO streamflixdo2024;"; cat /schemas/streamflix_schema_exam_version_postgresql.sql; } | $PSQL --dbname streamflix
if [ "${LOAD_SAMPLE_DATA:-0}" = "1" ]; then
  $PSQL --dbname streamflix_v2 -f /samples/streamflix_sample_rows.sql
fi
