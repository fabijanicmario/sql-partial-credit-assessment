# Which script produces which result of the paper

Numbering follows the submitted version (paper v5 and Supplementary File S1). Paths are relative
to `analysis/`; input files are described in [data-format.md](data-format.md). The column
"Checked" says whether the script was re-run on the authors' data while preparing this repository
and reproduced the published values.

## Paper

| Result | Script | Input | Checked |
|---|---|---|---|
| Figure 1 – system overview | – (drawing; see [architecture.md](architecture.md)) | – | – |
| Table 1 – agreement between teachers (all, FER, ABU) | `human_grading/table1_teacher_agreement.py` | 100 re-graded submissions | yes, exact |
| Table 2 – DA vs. teachers | `dynamic_analysis/da_vs_teacher_metrics.py` | final DA export (binary DA; ABU without the 24 submissions whose reference returned no rows) | yes, exact |
| Figure 2 – teacher scores by DA outcome | `dynamic_analysis/figure_da_vs_teacher.py` | `DA_figure5_da_vs_teacher.csv` | data match the paper (n = 8,853 FER) |
| Table 3 – assignments and submissions per category | `dataset/dataset_table.py` | `LLM_grading_runs_for_paper.csv` | yes, exact |
| Table 4 – SA by institution and calibration configuration | `static_analysis/sa_tables_recompute.py` | optimizer `*_per_solution.csv` | yes, exact |
| Table 5 – four LLMs, baseline prompt | `llm/llm_tables.py` | `LLM_grading_runs_for_paper.csv` | yes, exact |
| Table 6 – prompt configurations (FER) | `llm/llm_tables.py` | same | yes, exact |
| Table 7 – LLM by category and institution | `llm/llm_tables.py` | same | yes, exact |
| Table 8 – LLM by confidence level | `llm/llm_tables.py` | same | yes, exact |
| Table 9 – individual and hybrid methods | `hybrids/hybrid1_ml_fusion.py`, `hybrids/hybrid2_rule_based_fusion.py`, `hybrids/hybrid3_arbiter_evaluation.py` | hybrid inputs, arbiter output | yes, exact (with scikit-learn 1.7.0) |
| Figure 3 – hybrid scores vs. teacher scores | `figures/hybrid_composite_figure.py` | hybrid outputs | inputs checked (same files as Table 9) |
| Table 10 – rule-based fusion variants | `hybrids/hybrid2_rule_based_fusion.py` | hybrid inputs | yes, exact (note: the ABU OLS coefficient of DA is +0.049) |
| Table 11 – arbiter by DA outcome | `hybrids/hybrid3_by_da_outcome.py` | arbiter output | yes, exact |
| Table 12 – training vs. held-out assignments | `robustness/heldout_hybrid_eval.py` | hybrid outputs + `split/split_fer_all` (FER) and `split/abu_institution_specific_current_ids` (ABU) | yes, exact |

## Supplementary File S1

| Result | Script | Checked |
|---|---|---|
| Figure S1 – SA workflow | – (drawing) | – |
| Tables S1–S4 – SA per calibration level and category | `static_analysis/sa_tables_recompute.py` | yes, exact |
| Figures S2–S4 – paired slope graphs | `human_grading/slope_graphs_teachers.py`, `human_grading/slope_graphs_sa_vs_teachers.py` | inputs checked (same data as Table 1) |
| Table S5 – paired differences between the four LLMs | `llm/llm_tables.py` | yes, exact |
| Table S6 – paired differences between prompt configurations | `llm/llm_tables.py` | yes, exact |
| Table S7 – all candidate models of hybrid method 1 | `hybrids/hybrid1_ml_fusion.py` | yes, exact (with scikit-learn 1.7.0) |
| Tables S8–S9 – rule-based fusion variants | `hybrids/hybrid2_rule_based_fusion.py` | yes, exact |
| Figure S5 – error distributions of the hybrids | `figures/hybrid_error_histograms.py` | inputs checked (same files as Table 9) |
| Figures S6–S7 – database schemas | `databases/*.sql` | – |
| Table S10 – submission- vs. assignment-level bootstrap | `robustness/cluster_bootstrap_sensitivity.py` | yes, exact |

Shared metric definitions: `common/metrics.py` (ICC(2,1) with McGraw–Wong F-based 95% CI;
RMSE, MAE, MBE in pp). Paired bootstraps use 10,000 resamples and seed 42.

## Known differences

* Hybrid method 1 at ABU depends on the scikit-learn version: the two Gradient Boosting candidates
  (`subsample=0.8`) give slightly different results in other versions although `random_state=42`
  is set, and a different candidate can then be selected. The paper used scikit-learn 1.7.0,
  which is pinned in `analysis/requirements.txt`; with it, Table 9 and Table S7 are reproduced
  exactly (e.g. Gradient Boosting at ABU: RMSE 23.88, ICC(2,1) 0.813, ΔICC 0.050 [0.016, 0.085]).
* Streamflix exists in more than one version. Most FER exams used the 25-table version
  (`databases/streamflix_schema_postgresql.sql`); earlier exams used a 23-table version
  (`databases/streamflix_schema_exam_version_postgresql.sql`: Pack.PricePerMonth,
  OwnerPack.PackStartDateTime/PackEndDateTime, no PackParam and Payment). DA ran every FER
  submission on the 25-table version first and, if the result was not correct there, also on the
  earlier versions, keeping the best result (columns `database` and `databases_tried` of the DA
  export): 7,633 submissions were scored on the 25-table version, 1,219 on the 23-table version
  (621 of them correct) and 1 on a third version. The LLM prompts contain the 23-table version for
  all FER assignments.
* LLM grading scripts (`services/llm-grader`, see its README): the baseline prompt (Table 5),
  GPT-4.1 runs 1–7 (Table 6; preserved in the state of run 5; the prompt variants of runs 2–3 and
  6–7 are given in S1) and DeepSeek-V4-Pro on the main dataset (runs 50001 and 500). The GPT-4.1
  prompts and the baseline prompt were written in Croatian; S1 gives them in English translation.
