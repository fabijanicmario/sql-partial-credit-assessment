#!/usr/bin/env bash
# Run every analysis script on a synthetic dataset (smoke test; numbers are meaningless).
#   bash examples/run_all.sh            # writes to ./example_run
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
A="$ROOT/analysis"
export SPC_WORKDIR="${SPC_WORKDIR:-$PWD/example_run}" MPLBACKEND=Agg
D="$SPC_WORKDIR/data"; O="$SPC_WORKDIR/output"; S=bez_rucnog_pregleda/summary_scores.csv
NB="${N_BOOT:-500}"   # the paper uses 10000

python "$ROOT/examples/make_synthetic_data.py" --workdir "$SPC_WORKDIR"
mkdir -p "$O"; cd "$O"

python "$A/human_grading/table1_teacher_agreement.py" --input "$D/Random_100_graded - experts comparison.csv" --out "$O/table1.csv"
python "$A/human_grading/teacher_agreement_icc.py"
python "$A/human_grading/slope_graphs_teachers.py"
python "$A/human_grading/slope_graphs_sa_vs_teachers.py"
python "$A/dynamic_analysis/da_vs_teacher_metrics.py"
python "$A/dynamic_analysis/figure_da_vs_teacher.py" --input "$D/DA_figure5_da_vs_teacher.csv" --outdir "$O/DA"
python "$A/static_analysis/sa_metrics_whole_dataset.py"
python "$A/static_analysis/sa_metrics_shared_categories.py"
python "$A/static_analysis/sa_metrics_institution_categories.py"
python "$A/static_analysis/sa_tables_recompute.py" --results-dir "$D/optimizer_results" --out "$O/sa_tables.xlsx"
python "$A/dataset/dataset_table.py" --input "$D/LLM_grading_runs_for_paper.csv" --out "$O/table3.csv"
python "$A/llm/llm_tables.py" --input "$D/LLM_grading_runs_for_paper.csv" --out-dir "$O/llm" --n-boot "$NB"

FIG=()
for I in FER ABU; do
  python "$A/hybrids/hybrid1_ml_fusion.py" --input "$D/hybrid_input_$I.csv" --output "$O/h1_$I/summary" --no-manual-review --n-boot "$NB"
  python "$A/hybrids/hybrid2_rule_based_fusion.py" --input "$D/hybrid_input_$I.csv" --output "$O/h2_$I/summary" --no-manual-review
  python "$A/hybrids/hybrid3_arbiter_evaluation.py" --input "$D/hybrid3_arbiter_output_$I.csv" --output "$O/h3_$I/summary" --no-manual-review
  python "$A/robustness/heldout_hybrid_eval.py" --h1 "$O/h1_$I/$S" --h2 "$O/h2_$I/$S" --h3 "$O/h3_$I/$S" \
      --input "$D/hybrid_input_$I.csv" --split "$D/split_$I.csv" --out "$O/heldout_$I.csv" --n-boot "$NB"
  python "$A/robustness/cluster_bootstrap_sensitivity.py" --h1 "$O/h1_$I/$S" --h2 "$O/h2_$I/$S" --h3 "$O/h3_$I/$S" \
      --input "$D/hybrid_input_$I.csv" --out "$O/cluster_$I.csv" --n-boot "$NB"
  i=$(echo "$I" | tr 'A-Z' 'a-z')
  for h in h1 h2 h3; do FIG+=(--"$i-$h" "$O/${h}_$I/$S"); done
done
python "$A/hybrids/hybrid3_by_da_outcome.py" --fer "$D/hybrid3_arbiter_output_FER.csv" --abu "$D/hybrid3_arbiter_output_ABU.csv" --out "$O/table11.csv"
python "$A/figures/hybrid_composite_figure.py" "${FIG[@]}" --out "$O/Figure_hybrids"
python "$A/figures/hybrid_error_histograms.py" "${FIG[@]}" --out "$O/Figure_hybrid_errors"
echo "All scripts finished. Output: $O"
