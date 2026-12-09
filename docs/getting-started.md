# Getting started: set up the system and run the grading methods

This guide takes you from a fresh clone to scores from every method of the paper, using the
invented sample data in `examples/` (two assignments, five submissions). With your own data,
follow the same steps after filling the grading database with your assignments and submissions.

| Step | What you get | Needs |
|---|---|---|
| 1–2 | the repository and the tools | Git, Python, Node.js, Docker |
| 3 | every analysis script run on synthetic data (fastest check) | Python only |
| 4–5 | the grading pipeline running (RabbitMQ, parser, SA, DA, PostgreSQL) | Docker |
| 6 | SQL Server for ABU-style assignments (optional) | Docker |
| 7 | dynamic analysis (DA) and static analysis (SA) scores | steps 4–5 |
| 8 | LLM scores (DeepSeek-V4-Pro through OpenRouter) | OpenRouter API key |
| 9 | hybrid methods 1, 2 and 3 | Python; an API key for 3 |
| 10 | SA calibration with GA, PSO or BO | steps 4–5, a lot of time |

Commands are given for bash (Linux, macOS, WSL or Git Bash on Windows). Where PowerShell
differs, the PowerShell version is given as well. All commands start in the repository root
unless stated otherwise.

## 1. Prerequisites

- **Git**
- **Python 3.11 or newer**
- **Node.js 20 or newer** with npm (tested with Node.js 22)
- **Docker** with Compose v2 (Docker Desktop on Windows and macOS). Allow Docker at least 4 GB
  of memory, or 6 GB with SQL Server.
- Optional: an **OpenRouter API key** for LLM grading and the LLM arbiter (LLM calls are paid).

## 2. Get the code

```bash
git clone https://github.com/fabijanicmario/sql-partial-credit-assessment.git
cd sql-partial-credit-assessment
```

## 3. Quick check: the analysis scripts on synthetic data

This step needs neither Docker nor the pipeline. It generates a random dataset in the format of
the real input files and runs every analysis script on it (the numbers are meaningless).

```bash
python -m venv .venv
source .venv/bin/activate            # PowerShell: .venv\Scripts\Activate.ps1
pip install -r analysis/requirements.txt
bash examples/run_all.sh             # takes a few minutes; output in ./example_run/output
```

On Windows, run `run_all.sh` from Git Bash or WSL. Keep scikit-learn at the pinned version
(1.7.0): hybrid method 1 gives slightly different results with other versions.

The file names and columns that the scripts expect are listed in
[data-format.md](data-format.md), and [paper-mapping.md](paper-mapping.md) shows which script
produces which table or figure of the paper.

## 4. Configure the environment

```bash
cp .env.example .env                 # PowerShell: Copy-Item .env.example .env
```

Open `.env` and set at least:

- `PG_PASSWORD`, and the same password inside `DATABASE_URL`
  (`postgresql://postgres:<PG_PASSWORD>@localhost:5432/grader`);
- `MSSQL_PASSWORD`, only if you use SQL Server (at least 8 characters with upper- and lower-case
  letters, a digit and a symbol);
- `LOAD_SAMPLE_DATA=1` to load the invented sample rows (the default);
- `OPENROUTER_API_KEY`, only for steps 8 and 9.

`.env` is listed in `.gitignore`; never commit it.

The runners in steps 7–10 read these variables from the environment. Load them into each new
terminal before running a runner:

```bash
set -a; source .env; set +a
```

```powershell
Get-Content .env | Where-Object { $_ -match '^\s*[A-Za-z_]+=' } | ForEach-Object {
  $name, $value = $_ -split '=', 2
  Set-Item "env:$($name.Trim())" (($value -replace '\s+#.*$', '').Trim())
}
```

## 5. Start the grading pipeline

```bash
docker compose --env-file .env -f deploy/docker-compose.yml up --build -d
docker compose --env-file .env -f deploy/docker-compose.yml ps
```

The first start builds six images and takes several minutes. When it finishes, all services
should be `running` and `codd-rabbitmq` should be `healthy`. The PostgreSQL container
(`codd-postgres`, port 5432) now holds:

| Database | Contents |
|---|---|
| `streamflix_v2` | Streamflix test database, 25 tables in schema `public` (used for DA of FER-style assignments) |
| `streamflix` | earlier 23-table version in schema `streamflixdo2024` |
| `grader` | grading database: assignments, submissions, teacher scores, LLM results |

With `LOAD_SAMPLE_DATA=1`, `grader` contains two assignments (`idtask` 1 on Streamflix and 2 on
AdventureWorksOBP) with five submissions, and `streamflix_v2` a few invented tracks.

Check the data:

```bash
docker compose --env-file .env -f deploy/docker-compose.yml exec codd-postgres \
  psql -U postgres -d grader -c "SELECT idtograde, taskid, teachergradedpoints FROM tograde;"
```

The RabbitMQ management page is at http://localhost:15672 (user `guest`, password `guest`).

The databases are created only on the first start. To recreate them, for example after changing
`LOAD_SAMPLE_DATA`, remove the volumes: `docker compose --env-file .env -f deploy/docker-compose.yml down -v`.

## 6. Optional: SQL Server for ABU-style assignments

DA of assignments with `engineid = 2` runs on SQL Server. Skip this step if you only grade
PostgreSQL assignments (in step 7, grade only `TASK_IDS=1`).

```bash
docker compose --env-file .env -f deploy/docker-compose.yml --profile mssql up -d
# wait about 30 s until SQL Server has started, then create the database and load the DDL and sample rows:
C="docker compose --env-file .env -f deploy/docker-compose.yml exec codd-mssql /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P $MSSQL_PASSWORD"
$C -Q "CREATE DATABASE AdventureWorksOBP"
$C -d AdventureWorksOBP -i /init/adventureworksobp_schema_mssql.sql
$C -d AdventureWorksOBP -i /init/adventureworksobp_sample_rows.sql
```

(`$MSSQL_PASSWORD` comes from `.env`, loaded as in step 4. In PowerShell, write the three
commands out in full and use `$env:MSSQL_PASSWORD`.)

## 7. Dynamic and static analysis

The batch runner reads the submissions from the grading database, sends each one through the
pipeline and writes the scores to `final_results.json` in its folder.

```bash
cd services/batch-runner
npm install
```

**Static analysis** with the default configuration (`src/config/config_FER.json`):

```bash
TASK_IDS=1 npm start                 # PowerShell: $env:TASK_IDS="1"; npm start
```

**Static analysis with a calibrated configuration.** The configurations calibrated in the paper
are in `services/optimizer/results/best_configs/` (one per algorithm, institution and assignment
category; for example `pso_fer_pool2_best_config.json` = PSO, FER, category 2 INNER JOIN):

```bash
CONFIG_JSON_PATH=../optimizer/results/best_configs/pso_fer_pool2_best_config.json TASK_IDS=1 npm start
```

**Dynamic analysis** (binary, as in the paper: full marks if the result set matches that of the
reference solution, otherwise zero):

```bash
CONFIG_JSON_PATH=./src/config/config_DA.json TASK_IDS=1 npm start
```

`TASK_IDS` selects the assignments (comma-separated `idtask` values, for example `TASK_IDS=1,2`
once SQL Server is set up); without it, all assignments in the database are graded. The DBMS of
each assignment is taken from `task.engineid` (1 = PostgreSQL, database `streamflix_v2`;
2 = SQL Server, database `AdventureWorksOBP`).

The runner prints each submission with the teacher's and the method's score and writes:

| File | Contents |
|---|---|
| `final_results.json` | one record per submission: `idtograde`, `teacher_points`, `gradergradedpoints`, `max_points`, feedback |
| `export_ids.json`, `error_ids.json` | submissions graded without and with warnings |

With the sample data and the DA configuration, submission 1 (correct, written differently from
the reference) should receive full marks and submissions 2 and 3 zero, because their result sets
differ from that of the reference solution.

## 8. LLM grading

Requires `OPENROUTER_API_KEY` and `DATABASE_URL` in the environment (step 4) and the running
PostgreSQL container. The scores are written to the `graded` table of the grading database.

```bash
cd services/llm-grader
npm install
SCHEMA_SOURCE=1 RUN_NUMBER=1 BATCH_LIMIT=10 node grade_deepseek_schema.js
```

| Variable | Meaning | Default |
|---|---|---|
| `SCHEMA_SOURCE` | `1` = PostgreSQL assignments (Streamflix schema in the prompt), `2` = SQL Server assignments (AdventureWorksOBP) | `2` |
| `RUN_NUMBER` | number stored with every score, to tell runs apart | `500` |
| `BATCH_LIMIT` | maximum number of submissions graded in one call of the script | `1200` |

The script grades only submissions that have no DeepSeek score yet, so it can be re-run after an
interruption. View the results:

```sql
SELECT togradeid, givenpercentage, confidence, teachergradedpercentage FROM graded WHERE run = 1;
```

The other prompt configurations of the paper (baseline prompt, GPT-4.1 runs) are described in
[services/llm-grader/README.md](../services/llm-grader/README.md).

## 9. Hybrid methods

The hybrid methods combine the DA, SA and LLM scores of each submission. Put them in a CSV file
with the columns

```
idtograde,idtask,pool,tasksourceid,Teacher_score,DA_score,SA_score,LLM_score,LLM_confidence
```

all scores on the [0, 1] scale (format: [data-format.md](data-format.md); a three-row example:
`examples/sample_inputs/hybrid_input_FER.csv`). The methods use 30-fold cross-validation, so the
file needs at least a few hundred submissions (the paper used 500 per institution). To try them
out, use the synthetic 500-row files created in step 3, with the Python environment of step 3:

```bash
python analysis/hybrids/hybrid1_ml_fusion.py --input example_run/data/hybrid_input_FER.csv --output out/h1_FER/summary --no-manual-review
python analysis/hybrids/hybrid2_rule_based_fusion.py --input example_run/data/hybrid_input_FER.csv --output out/h2_FER/summary --no-manual-review
```

Each script prints the out-of-fold RMSE, MAE, MBE and ICC(2,1) of every candidate model or
variant and writes the per-submission scores and a report next to the `--output` path (in a
subfolder such as `out/h1_FER/bez_rucnog_pregleda/`).

**Hybrid method 3 (LLM arbiter)** needs `OPENROUTER_API_KEY`:

```bash
cd services/llm-arbiter
npm install
DATA_DIR=../../examples/sample_inputs OUTPUT_DIR=./output ONLY=FER LIMIT=5 node final_decision_llm.js
python ../../analysis/hybrids/hybrid3_arbiter_evaluation.py --input output/Hybrid_3_final_decision_FER_DA_binaran.csv --output out/h3_FER/summary --no-manual-review
```

`INPUT_FER` and `INPUT_ABU` point to other input files; `ONLY` grades one institution; `LIMIT`
grades only the first rows. Submissions that already have a decision are skipped on a re-run.

## 10. Optional: calibrating the SA parameters

The optimizer searches the 26 SA parameters with GA, PSO or BO, grading the training
assignments through the pipeline for every candidate configuration (via
`services/calibration-runner`). One evaluation of the whole FER dataset took about 30 minutes,
and a full calibration several days.

```bash
cd services/optimizer
pip install -r requirements.txt
cd algorithms
python pso_search.py --help
```

The commands used for the paper, with the splits in `services/optimizer/split/`, are in
`algorithms/COMMANDS_hr.md` (in Croatian).

## Stopping and troubleshooting

```bash
docker compose --env-file .env -f deploy/docker-compose.yml down      # stop, keep the databases
docker compose --env-file .env -f deploy/docker-compose.yml down -v   # stop and delete the databases
```

| Symptom | Cause and fix |
|---|---|
| `PG_PASSWORD` or `MSSQL_PASSWORD` "must be set" | `.env` is missing or `--env-file .env` was not given; run the commands from the repository root |
| runner: `ECONNREFUSED 127.0.0.1:5672` | the pipeline is not running (step 5) or `RABBIT_MQ_AMQP` is not `amqp://localhost` |
| runner: `password authentication failed` | the environment was not loaded (step 4), or the password in `.env` differs from the one the database was created with; recreate with `down -v` |
| runner grades 0 submissions | `TASK_IDS` lists assignments that are not in the database |
| sample rows missing | the databases were created with `LOAD_SAMPLE_DATA=0`; recreate with `down -v` |
| DA of `engineid = 2` assignments fails | SQL Server is not set up (step 6) |
| LLM script: `Missing OPENROUTER_API_KEY` | set it in `.env` and load the environment again |
| a runner waits for a long time | DA or SA of one submission can take up to a few minutes; the runner gives up on a submission after 8 minutes |

The architecture and the message flow are described in [architecture.md](architecture.md).
