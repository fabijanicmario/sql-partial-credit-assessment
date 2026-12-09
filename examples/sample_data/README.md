# Sample database rows

Invented rows for the three databases, so that the grading services can be tried out without
real student data. **Everything here is fictitious.**

| File | Database | Content |
|---|---|---|
| `grading_db_sample_rows.sql` | grading database (`grader`) | 2 assignments (one FER-style on Streamflix, one ABU-style on AdventureWorksOBP), 5 student submissions with teacher scores, the grading methods |
| `streamflix_sample_rows.sql` | Streamflix, 25-table version (`streamflix_v2`, schema `public`) | 6 tracks with genres, movies and actors |
| `adventureworksobp_sample_rows.sql` | AdventureWorksOBP (SQL Server) | 2 categories, 3 subcategories, 4 products |

With `LOAD_SAMPLE_DATA=1` in `.env`, `deploy/docker-compose.yml` loads the first two files when
the PostgreSQL volume is created. Load the third into SQL Server after creating the schema from
`databases/adventureworksobp_schema_mssql.sql`, e.g. with `sqlcmd -i`.

The submissions are chosen so that dynamic analysis distinguishes them: on the sample rows,
submission 1 returns the same rows as the reference solution (written differently), submission 2
returns an extra row (missing date condition) and submission 3 returns different rows; for the
ABU assignment, submission 4 matches the reference and submission 5 does not.
