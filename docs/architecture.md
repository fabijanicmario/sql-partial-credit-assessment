# Architecture of the grading pipeline

The DA/SA pipeline is a set of Node.js microservices that communicate through RabbitMQ.
Each grading job is one student query plus a grading configuration (JSON, see
`services/batch-runner/src/config/config.template.json`).

```
batch-runner / calibration-runner
        │  job: {config, student query, reference query}
        ▼
   sql_queue ──► orchestrator (services/orchestrator)
                    │ normalises both queries, rejects non-SELECT / empty answers
                    │ config.analysis = 1 ───────────────► dynamic_analysis_queue ──► dynamic-analysis
                    │                                       runs both queries on PostgreSQL or SQL Server
                    │                                       (config.engine, config.database, config.schema)
                    │                                       and compares row counts, rows and columns
                    │ config.analysis = 2 ───────────────► static_analysis_queue ──► static-analysis
                    │                                       ├─► parser_queue ──► parser (SQL → AST,
                    │                                       │    mo-sql-parsing through a Python bridge)
                    │                                       └─ compares the clauses of both ASTs and
                    │                                          deducts points according to the weights
                    ▼
   result (points + feedback) is returned to the runner on its reply queue
```

* **DA (dynamic analysis)** – result-set comparison; in the paper it is used as a binary
  signal (1 = the student query returns the expected result).
* **SA (static analysis)** – clause-weighted partial credit. The weights and deductions
  (`SQL_CLAUSES_WEIGHT`, `*_METHOD_SETTINGS` in the configuration) are the parameters that
  `services/optimizer` calibrates.

## SA calibration

```
optimizer/algorithms/{ga,pso,bo}_search.py
   └─ evaluation.py (Evaluator)
        ├─ writes a candidate configuration to calibration-runner/src/config/config_<uuid>.json
        ├─ runs `node src/bootstrap.js config_<uuid>.json …` in services/calibration-runner
        │    (grades the train split through the pipeline above)
        └─ objective = MSE between SA and teacher scores on the train split
```

Splits are task-level (all submissions of an assignment are in the same subset):
`services/optimizer/split/*/split_tasks.csv`, produced by `split/make_split.py`
(seed 42, ~30 % test). Calibration levels:

| Level | Run id | Split |
|---|---|---|
| whole dataset | `<alg>_pool_all_combined` | `split_combined_all` |
| shared categories | `<alg>_pool<k>_combined` | `split_combined_all`, restricted with `--pools k` |
| institution-specific, FER | `<alg>_fer_pool<k>` | `split_fer_all` |
| institution-specific, ABU | `<alg>_abu_pool<k>` | `ABU_split_pool_<k>` |

Best configurations and run summaries are in `services/optimizer/results/`.

## LLM grading and Hybrid 3

* `services/llm-grader/grade_deepseek_schema.js` – prompt configuration used for the main
  dataset (database schema + assessment criteria + partial-credit ranges, JSON output with
  points, percentage, confidence). Reads the submissions from the grading database
  (`DATABASE_URL`) and writes to the `graded` table.
* `services/llm-grader/grade_baseline.js` – baseline prompt (Table 5).
* `services/llm-arbiter/final_decision_llm.js` – Hybrid 3: the LLM receives the assignment,
  the reference and student queries and the DA, SA and LLM scores and returns the final score
  (`finalpercentage`) and the basis of its decision.

## Deployment

* `deploy/docker-compose.yml` – everything on one machine (broker, four services, PostgreSQL,
  optionally SQL Server).
* `deploy/swarm/` – the Docker Swarm stack used in the experiments (local registry on
  `localhost:5000`, replicated parser / analysis services).
