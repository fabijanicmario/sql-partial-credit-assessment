# SQL partial-credit assessment: dynamic analysis, static analysis, LLMs and hybrids

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25008398.svg)](https://doi.org/10.5281/zenodo.25008398)

Code accompanying the paper

> Mario Fabijanić, Igor Mekterović, Danijel Kučak and Ognjen Orel, *Partial credit assessment of SQL queries*, Applied Sciences, 2026. DOI: [to be added]

The repository contains the grading pipeline and the analysis code used to compare four ways of
awarding partial credit for student SQL queries against teacher scores:

| Method | What it does | Code |
|---|---|---|
| **DA** – dynamic analysis | runs the student and the reference query on a test database and compares the result sets (binary: correct / not correct) | `services/dynamic-analysis` |
| **SA** – static analysis | parses both queries and awards clause-weighted partial credit; its ~70 parameters are calibrated against teacher scores with GA, PSO and BO | `services/parser`, `services/static-analysis`, `services/optimizer` |
| **LLM** | an LLM grades the query from the assignment, reference solution, database schema and grading instructions | `services/llm-grader` |
| **Hybrids 1–3** | ML fusion, rule-based fusion and an LLM arbiter that combine DA, SA and LLM | `analysis/hybrids`, `services/llm-arbiter` |

Student submissions and teacher scores are **not** included (students' exam work; see
[Data availability](#data-availability)). Every analysis script can be run on the synthetic
dataset produced by `examples/make_synthetic_data.py`.

## Repository layout

```
analysis/            scripts that produce the tables and figures of the paper (Python)
  common/metrics.py  ICC(2,1) with 95% CI, RMSE/MAE/MBE in percentage points
  human_grading/     agreement between teachers
  dynamic_analysis/  DA vs. teachers
  static_analysis/   SA vs. teachers (whole dataset, shared and institution-specific categories)
  llm/               LLM vs. teachers (model comparison, prompt configurations, categories, confidence)
  hybrids/           Hybrid methods 1, 2 and 3
  robustness/        held-out assignments, assignment-level (cluster) bootstrap
  figures/           composite hybrid figure, error histograms
services/            the grading pipeline (Node.js microservices + Python optimizer)
  broker/            RabbitMQ with the four queues
  orchestrator/      routes a grading job through parser → static analysis → dynamic analysis
  parser/            SQL → AST (mo-sql-parsing via a Python bridge)
  static-analysis/   clause-level comparison and partial credit
  dynamic-analysis/  executes queries on PostgreSQL / SQL Server and compares result sets
  batch-runner/      submits a CSV of submissions for grading with one configuration
  calibration-runner/ grades a split with a candidate configuration (called by the optimizer)
  optimizer/         GA / PSO / BO calibration of the SA parameters, splits, best configurations
  llm-grader/        LLM grading through OpenRouter (prompt used for the main dataset + baseline)
  llm-arbiter/       Hybrid 3: LLM decides the final score from DA, SA and LLM scores
databases/           DDL of the two test databases and of the grading database (no data)
deploy/              docker-compose.yml for one machine; swarm/ = multi-node set-up used in the study
docs/                architecture, data formats, mapping of scripts to the paper, publishing notes
examples/            synthetic data generator, a script that runs every analysis,
                     sample_inputs/ (invented rows of every analysis input file) and
                     sample_data/ (invented rows for the grading and test databases)
```

## Quick start: analysis on synthetic data

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r analysis/requirements.txt
bash examples/run_all.sh            # creates ./example_run/{data,output}
```

With the real data, put the input files in `$SPC_WORKDIR/data` (file names and columns in
[docs/data-format.md](docs/data-format.md)) and run the scripts listed in
[docs/paper-mapping.md](docs/paper-mapping.md).

## Quick start: grading pipeline

```bash
cp .env.example .env                # set the passwords
docker compose --env-file .env -f deploy/docker-compose.yml up --build -d
set -a; source .env; set +a       # the runners read PG_* and RABBIT_MQ_AMQP from the environment
cd services/batch-runner && npm install
npm start                           # grading configuration: config.yml -> src/config/config_FER.json
```

The runners read the submissions from the grading database (`grader`, schema in
`databases/grading_db_schema_postgresql.sql`, created empty by docker-compose); the tasks to
grade are selected in the query in `src/bootstrap.js`. The test databases are created from the
DDL; set `LOAD_SAMPLE_DATA=1` in `.env` to add the invented rows of `examples/sample_data/`
(two assignments, five submissions), otherwise fill the tables with your own rows first.

SA calibration (requires the pipeline to be running):

```bash
cd services/optimizer && pip install -r requirements.txt
python algorithms/pso_search.py --help        # see algorithms/COMMANDS_hr.md for the runs used in the paper
```

LLM grading (requires an OpenRouter key and the grading database, `databases/grading_db_schema_postgresql.sql`):

```bash
cd services/llm-grader && npm install && node grade_deepseek_schema.js
```

The architecture and message flow are described in [docs/architecture.md](docs/architecture.md).

## Reproducibility

The repository supports reproduction at two levels.

**From the intermediate data files (verified).** Given the input files described in
`docs/data-format.md`, the scripts in `analysis/` reproduce every table of the paper and of
Supplementary File S1 to the last reported digit; this was checked on the authors' data
(see `docs/paper-mapping.md`). Use the package versions in `analysis/requirements.txt`
(scikit-learn 1.7.0 is required for hybrid method 1). These files contain student data and
are not distributed (see Data availability); invented files in the same format are provided in
`examples/sample_inputs/` so that every script can be run.

**From the raw submissions (not fully reproducible).** Re-running the whole pipeline would
also require the student submissions, the rows of the test databases (only their DDL is
included), the full SA calibration (several days of computation) and new LLM calls. LLM scores
obtained through an API are not exactly reproducible even with temperature 0 and a fixed seed,
and some of the model versions used may no longer be available. The GPT-4.1 grading script is
preserved only in the state of run 5; the prompts of runs 2–3 and 6–7 are given in
Supplementary File S1.

ID note: the ABU assignments were re-imported after the SA calibration, so the ABU split files
used by the optimizer (`services/optimizer/split/ABU_split_pool_*`) use the earlier assignment
IDs. `services/optimizer/split/abu_institution_specific_current_ids/split_tasks.csv` gives the
same split with both IDs (`idtask` = current, `idtask_old` = earlier) and is the file used for
Table 12 together with `split_fer_all/split_tasks.csv` for FER.

## Data availability

The submissions come from two higher-education institutions (FER, University of Zagreb, and
ABU, Algebra Bernays University). They are students' work and cannot be published. The
repository contains the code, the database schemas, the calibrated SA configurations
(`services/optimizer/results/best_configs`), task-level train/test splits (assignment IDs
only), the prompts and invented sample data. The student submissions and teacher scores are
not publicly available: although anonymised, they are students' exam work, and under the
conditions of the ethics approval (Ethics Committee of FER, University of Zagreb) the dataset is
not to be published.

## Notes

* Comments and console messages in some scripts are in Croatian.

## Authors

The code was written by Mario Fabijanić. Authors of the paper:

* Mario Fabijanić, Algebra Bernays University, Zagreb ([ORCID 0000-0002-6456-3182](https://orcid.org/0000-0002-6456-3182)), mario.fabijanic@algebra.hr
* Igor Mekterović, University of Zagreb, Faculty of Electrical Engineering and Computing ([ORCID 0000-0002-9813-1935](https://orcid.org/0000-0002-9813-1935))
* Danijel Kučak, Algebra Bernays University, Zagreb ([ORCID 0000-0003-2947-2389](https://orcid.org/0000-0003-2947-2389))
* Ognjen Orel, University of Zagreb, University Computing Centre (SRCE) ([ORCID 0000-0001-8903-6605](https://orcid.org/0000-0001-8903-6605))

## Citation and licence

Please cite the paper above. To cite the code itself, use the archived release on Zenodo:

> Fabijanić, M. (2026). *sql-partial-credit-assessment* (Version 1.0.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25008398

See also `CITATION.cff`. The code is released under the MIT licence (`LICENSE`).
