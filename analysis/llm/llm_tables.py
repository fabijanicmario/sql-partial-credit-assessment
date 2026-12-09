"""Tables 5-8 of the paper: agreement of LLM scores with teacher scores.

Input: one CSV with one row per (grading run, submission), see docs/data-format.md
(file LLM_grading_runs_for_paper.csv). Required columns:
  db_run, model, prompt_config, in_exp1_100, in_exp2_10670, in_main_dataset,
  institution, togradeid, category_no, category, teacher_pct_capped, llm_pct,
  llm_confidence

  Table 5 - four LLMs, identical baseline prompt, same 100 submissions
  Table 6 - five prompt configurations on the FER submissions of the main
            dataset graded in all five configurations
  Table 7 - DeepSeek-V4-Pro on the main dataset by category and institution
  Table 8 - main dataset by LLM confidence level

Usage:
  python llm_tables.py --input LLM_grading_runs_for_paper.csv --out-dir output/llm
"""
import argparse
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from common.metrics import icc21, summary  # noqa: E402

# Experiment 1 (Table 5): 100 submissions of the main dataset, 50 FER + 50 ABU, rows flagged in_exp1_100.
# 47 of them had already been graded by Gemini, Claude and DeepSeek in runs 63/66/65; the other 53
# were graded in runs 7063/7066/7065. GPT-4.1 graded all 100 in run 7001.
EXP1_RUNS = {"GPT-4.1": [7001], "Gemini 3.1 Pro": [63, 7063], "Claude Opus 4.6": [66, 7066],
             "DeepSeek-V4-Pro": [65, 7065]}
# FER database runs of the prompt configurations (Table 6), in order of guidance
EXP2_FER_RUNS = [(1, "1", "GPT-4.1", "Baseline"),
                 (50001, "8-9", "DeepSeek-V4-Pro", "+ DB schema"),
                 (3, "2-3", "GPT-4.1", "+ DB schema + grading instructions"),
                 (5, "4-5", "GPT-4.1", "+ DB schema + grading instructions + clause weights"),
                 (7, "6-7", "GPT-4.1", "+ DB schema + assessment criteria + partial-credit ranges")]
CONF_LEVELS = [("Low (<= 0.85)", -np.inf, 0.85), ("Moderate (0.85-0.90]", 0.85, 0.90),
               ("High (0.90-0.95]", 0.90, 0.95), ("Very high (> 0.95)", 0.95, np.inf)]


def scores(df):
    """Teacher and LLM scores as shares of the maximum points (from the *_pct columns, rounded to
    four decimals in the CSV; Tables 6-8 were computed from these columns)."""
    return df["teacher_pct_capped"].to_numpy(float) / 100, df["llm_pct"].to_numpy(float) / 100


def scores_from_points(df):
    """Same, computed from the unrounded points (Table 5 was computed from points / max points)."""
    m = df["max_points"].to_numpy(float)
    return (np.clip(df["teacher_points"].to_numpy(float) / m, 0, 1),
            np.clip(df["llm_points"].to_numpy(float) / m, 0, 1))


def main_dataset(d):
    """DeepSeek-V4-Pro on the main dataset (runs 500 and 50001, rows flagged in_main_dataset)."""
    return d[d.db_run.isin([500, 50001]) & d.in_main_dataset]


def table5(d):
    rows = []
    for name, runs in EXP1_RUNS.items():
        s = d[d.db_run.isin(runs) & d.in_exp1_100].drop_duplicates("togradeid")
        rows.append({"Model": name, **summary(*scores_from_points(s))})
    return pd.DataFrame(rows)


def table6(d, main):
    fer_ids = set(main.loc[main.institution == "FER", "togradeid"])
    for run, *_ in EXP2_FER_RUNS:
        fer_ids &= set(d.loc[(d.db_run == run) & (d.institution == "FER"), "togradeid"])
    rows = []
    for run, label, model, prompt in EXP2_FER_RUNS:
        s = d[(d.db_run == run) & (d.institution == "FER") & d.togradeid.isin(fer_ids)].drop_duplicates("togradeid")
        rows.append({"Runs": label, "Model": model, "Prompt": prompt, **summary(*scores(s))})
    return pd.DataFrame(rows)


def table7(main):
    rows = []
    for (no, cat), g in main.groupby(["category_no", "category"]):
        for inst, s in g.groupby("institution"):
            if len(s) >= 10:
                rows.append({"Category": f"{no}. {cat}", "Institution": inst, **summary(*scores(s))})
    for inst, s in list(main.groupby("institution")) + [("All", main)]:
        rows.append({"Category": "All categories", "Institution": inst, **summary(*scores(s))})
    return pd.DataFrame(rows)


def table8(main):
    m = main.dropna(subset=["llm_confidence"])
    rows = []
    for label, lo, hi in CONF_LEVELS + [("All", -np.inf, np.inf)]:
        s = m[(m.llm_confidence > lo) & (m.llm_confidence <= hi)]
        y, x = scores(s)
        rows.append({"Confidence level": label, **summary(y, x),
                     "|error| <= 20 pp": f"{(np.abs(x - y) * 100 <= 20).mean() * 100:.1f}%"})
    return pd.DataFrame(rows)


def _paired(y, xa, xb, n_boot, seed=42):
    """Paired bootstrap over submissions of the differences in RMSE (pp) and ICC(2,1) (a minus b)."""
    rng = np.random.default_rng(seed)
    n = len(y)
    rmse = lambda x, i: 100 * np.sqrt(((x[i] - y[i]) ** 2).mean())  # noqa: E731
    al = np.arange(n)
    dr, di = np.empty(n_boot), np.empty(n_boot)
    for b in range(n_boot):
        i = rng.integers(0, n, n)
        dr[b] = rmse(xa, i) - rmse(xb, i)
        di[b] = icc21(y[i], xa[i]) - icc21(y[i], xb[i])

    def fmt(pt, v, dec):
        lo, hi = np.percentile(v, [2.5, 97.5])
        return f"{pt:.{dec}f} [{lo:.{dec}f}, {hi:.{dec}f}]" + (" *" if lo > 0 or hi < 0 else "")
    return {"Delta RMSE": fmt(rmse(xa, al) - rmse(xb, al), dr, 2),
            "Delta ICC(2,1)": fmt(icc21(y, xa) - icc21(y, xb), di, 3)}


def table_s5(d, n_boot):
    """Table S5: paired differences between the four models of Table 5."""
    X, y = {}, None
    for name, runs in EXP1_RUNS.items():
        s = d[d.db_run.isin(runs) & d.in_exp1_100].drop_duplicates("togradeid").sort_values("togradeid")
        y, X[name] = scores_from_points(s)
    k = {"Claude": "Claude Opus 4.6", "Gemini": "Gemini 3.1 Pro", "DeepSeek": "DeepSeek-V4-Pro", "GPT-4.1": "GPT-4.1"}
    pairs = [("Claude", "Gemini"), ("DeepSeek", "Gemini"), ("DeepSeek", "Claude"),
             ("GPT-4.1", "Gemini"), ("GPT-4.1", "Claude"), ("GPT-4.1", "DeepSeek")]
    return pd.DataFrame([{"Comparison": f"{a} - {b}", **_paired(y, X[k[a]], X[k[b]], n_boot)} for a, b in pairs])


def table_s6(d, main, n_boot):
    """Table S6: paired differences between the prompt configurations of Table 6 (FER)."""
    fer_ids = set(main.loc[main.institution == "FER", "togradeid"])
    for run, *_ in EXP2_FER_RUNS:
        fer_ids &= set(d.loc[(d.db_run == run) & (d.institution == "FER"), "togradeid"])
    X, y = {}, None
    for run, label, *_ in EXP2_FER_RUNS:
        s = (d[(d.db_run == run) & (d.institution == "FER") & d.togradeid.isin(fer_ids)]
             .drop_duplicates("togradeid").sort_values("togradeid"))
        y, X[label] = scores(s)
    pairs = [("2-3", "1"), ("4-5", "2-3"), ("6-7", "4-5"), ("6-7", "2-3"), ("8-9", "1"), ("8-9", "2-3")]
    return pd.DataFrame([{"Comparison": f"Runs {a} - runs {b}", **_paired(y, X[a], X[b], n_boot)} for a, b in pairs])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True)
    ap.add_argument("--out-dir", default="output/llm")
    ap.add_argument("--n-boot", type=int, default=10000, help="bootstrap resamples for Tables S5-S6 (0 = skip)")
    a = ap.parse_args()
    d = pd.read_csv(a.input, encoding="utf-8-sig")
    for c in ("in_exp1_100", "in_exp2_10670", "in_main_dataset"):
        d[c] = d[c].astype(str).str.lower().isin(["true", "1"])
    main_ds = main_dataset(d)
    os.makedirs(a.out_dir, exist_ok=True)
    pd.set_option("display.width", 200)
    for name, t in [("table5_llm_models", table5(d)), ("table6_prompt_configurations", table6(d, main_ds)),
                    ("table7_llm_by_category", table7(main_ds)), ("table8_llm_confidence", table8(main_ds))] + (
            [("tableS5_model_differences", table_s5(d, a.n_boot)),
             ("tableS6_configuration_differences", table_s6(d, main_ds, a.n_boot))] if a.n_boot else []):
        print(f"\n== {name}\n{t.to_string(index=False)}")
        t.to_csv(os.path.join(a.out_dir, name + ".csv"), index=False)


if __name__ == "__main__":
    main()
