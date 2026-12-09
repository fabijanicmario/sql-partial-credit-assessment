# Input data formats

The real data (student submissions and teacher scores) are not public. This page lists the
files the scripts expect so that the analysis can be repeated on other data.
`examples/make_synthetic_data.py` writes a synthetic file for every entry below, and
[`examples/sample_inputs/`](../examples/sample_inputs/) contains a few invented rows of each file.

Conventions:
* Scores are shares of the maximum points in **[0, 1]** unless stated otherwise; metrics are
  reported in percentage points (pp).
* `tasksourceid` / `idtasksource`: 1 = FER (PostgreSQL, Streamflix), 2 = ABU (SQL Server,
  AdventureWorksOBP).
* `pool` / `category_no`: assignment category 1–10 (1 Simple SELECT … 10 Subquery in FROM).
* Most loaders accept `,` or `;` as separator and `.` or `,` as decimal mark.
* Scripts with fixed file names read `$SPC_WORKDIR/data/<file>` (default `./data`).

## Grading database

`databases/grading_db_schema_postgresql.sql`. Main tables: `task` (assignment, reference
solution `correctsolution`, `maxpoints`, `taskcode`, `engineid`, `tasksourceid`), `taskconfig`
and `taskpool` (category), `tograde` (one row per submission: `studentsolution`,
`teachergradedpoints`, `teacherfeedback`), `graded` (LLM results: points, percentage,
confidence, raw response, run). The runners and the LLM grader read from and write to it.

## Human grading – `analysis/human_grading`

`Random_100_graded - experts comparison.csv` (`;`, decimal `,`), 100 submissions, scores in %:

| column | meaning |
|---|---|
| `tasksourceid` | institution |
| `Teacher_prcnt` | original teacher score |
| `Teacher_1`, `Teacher_2` | independent re-grading by two teachers |
| `Teacher_1tg` | re-grading by Teacher 1 with the grading guidelines |
| `Teacher_gs_run_6` | SA score |
| `ChatGPT_prcnt`, `Claude_prcnt` | LLM scores (optional) |

`Random_100_graded.csv` (`;`, decimal `,`): `tasksourceid`, `Teacher_gs` (SA), `Teacher_1`, `Teacher_2`.

## Dynamic analysis – `analysis/dynamic_analysis`

`DA_za_analizu.csv`: `idtograde`, `idtasksource`, `DA_score` (0/1), `teacher_score` (0–1).

`DA_figure5_da_vs_teacher.csv` (aggregated, for the figure): `institution`, `bin_order`,
`teacher_score_bin` (`0–20` … `80–100`), `da_score` (0/1), `count`, `n_institution`, `share_pct`.

## Static analysis – `analysis/static_analysis`

`SA_za_analizu_svi_zajedno.csv`, `SA_za_analizu_po_kategorijama.csv`,
`SA_za_analizu_po_kategorijama_i_institucijama.csv` (whole dataset, shared categories,
institution-specific categories; same columns):
`idtograde, idtasksource, idtask, pool, train, teacher_feedback, grader_feedback, max_points,
teacher_points, gradergradedpoints, teacher_score, SA_score_GA, SA_score_PSO, SA_score_BO`.

`sa_tables_recompute.py` reads the optimizer output directly:
`<run-id>_best_{train,test}_per_solution.csv` with
`status, idtask, idtograde, actual, grader, maxpoints, tasksourceid, pool, subset`
(`actual` = teacher points, `grader` = SA points).

## LLM – `analysis/llm/llm_tables.py`

`LLM_grading_runs_for_paper.csv`, one row per (grading run, submission):

| column | meaning |
|---|---|
| `db_run` | run id. Model comparison (Table 5): 7001 = GPT-4.1 on all 100 submissions; Gemini, Claude and DeepSeek graded 47 of them in runs 63/66/65 and the other 53 in runs 7063/7066/7065. Prompt configurations on FER (Table 6): 1 = GPT-4.1 baseline, 3/5/7 = GPT-4.1 configurations 2-3/4-5/6-7. Main dataset, DeepSeek-V4-Pro, configuration 8-9: 50001 = FER, 500 = ABU |
| `model`, `model_id`, `prompt_config`, `prompt_contents`, `prompt_appendix` | descriptive |
| `in_exp1_100`, `in_exp2_10670`, `in_main_dataset` | booleans: row belongs to the 100-submission model comparison (50 FER + 50 ABU from the main dataset), to the earlier 10,670-submission set, to the final dataset |
| `institution` | FER / ABU |
| `togradeid`, `idtask`, `category_no`, `category` | submission, assignment, category |
| `max_points`, `teacher_points`, `teacher_pct_capped` | teacher score (pct capped at 100) |
| `llm_points`, `llm_pct`, `llm_confidence` | LLM score and self-reported confidence (0–1) |

## Hybrids – `analysis/hybrids`, `analysis/robustness`, `analysis/figures`

Hybrid input (one file per institution, 500 submissions each; in the study
`hyb_ts1_…_DA_binaran.csv` = FER, `hyb_ts2_…_DA_binaran.csv` = ABU):
`idtograde, idtask, pool, Teacher_score, DA_score, SA_score, LLM_score, LLM_confidence`.
`idtask` is needed for `--group-cv`, the held-out evaluation and the cluster bootstrap.

Hybrid 3 input = output of `services/llm-arbiter` (`Hybrid_3_final_decision_<INST>_DA_binaran.csv`):
the hybrid input columns plus `finalpercentage` (0–100 or 0–1) and `decisionbasis`.

Hybrid scripts write `<output>/bez_rucnog_pregleda/summary_scores.csv` (`oof_score` for
Hybrids 1–2, `finalpercentage` for Hybrid 3); these files are the input of
`robustness/*.py` and `figures/*.py`.

Split for the held-out evaluation: `idtask` + `subset` (`train`/`test`), e.g.
`services/optimizer/split/split_fer_all/split_tasks.csv` for FER and
`split_combined_all/split_tasks.csv` for ABU.
