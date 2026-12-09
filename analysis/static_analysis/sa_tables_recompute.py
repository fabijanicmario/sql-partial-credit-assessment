"""Table 4 and Tables S1-S4: SA agreement with teacher scores for every
calibration configuration (whole dataset, shared categories, institution-specific
categories) and optimizer (GA, PSO, BO).

Input: the per-submission result files written by the optimizer
(services/optimizer/algorithms/evaluation.py -> evaluate_final), i.e. files
<run-id>_best_train_per_solution.csv and <run-id>_best_test_per_solution.csv,
with the columns idtograde, idtask, pool, tasksourceid, subset, status,
actual (teacher points), grader (SA points), maxpoints.

Run-id naming (as in services/optimizer/results):
  <alg>_pool_all_combined      whole dataset (one pool)
  <alg>_pool<k>_combined       shared category k (both institutions)
  <alg>_fer_pool<k>            institution-specific category k, FER
  <alg>_abu_pool<k>            institution-specific category k, ABU
ABU categories 1, 3 and 10 have no FER assignments, so their shared calibration is
the ABU-only run. SA scores are clipped to [0, 1] before computing the metrics, and
the FER assignment that was later removed from the dataset (idtask 42) is excluded.

Usage:
  python sa_tables_recompute.py --results-dir <dir with *_per_solution.csv> --out sa_tables.xlsx
"""
import argparse
import glob
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from common.metrics import icc21  # noqa: E402

CAT = {1: "1. Simple SELECT", 2: "2. INNER JOIN", 3: "3. OUTER JOINS", 4: "4. Multiple JOINS",
       5: "5. Complex JOINS", 6: "6. Simple GROUP BY", 7: "7. Advanced GROUP BY",
       8: "8. Subquery in SELECT", 9: "9. Subquery in WHERE", 10: "10. Subquery in FROM"}
CONF = {
    "whole": lambda a: [f"{a}_pool_all_combined_best_*_per_solution.csv"],
    "shared": lambda a: [f"{a}_pool[2-9]_combined_best_*_per_solution.csv"]
                        + [f"{a}_abu_pool{p}_best_*_per_solution.csv" for p in (1, 3, 10)],
    "inst": lambda a: [f"{a}_fer_pool[2-9]_best_*_per_solution.csv", f"{a}_abu_pool[1-9]_best_*_per_solution.csv",
                       f"{a}_abu_pool10_best_*_per_solution.csv"],
}
# FER assignments held out in both the joint and the FER-only split (Table 4, last column)
COMMON_TEST_FER = [1, 25, 27, 37, 44, 63, 66, 67, 82, 83, 97]
REMOVED_TASK = 42
ALGS = ("ga", "pso", "bo")


def load(results_dir, patterns):
    files = [f for p in patterns for f in glob.glob(os.path.join(results_dir, p))]
    if not files:
        raise SystemExit(f"No result files for {patterns} in {results_dir}")
    x = pd.concat([pd.read_csv(f) for f in files])
    x = x[(x.status == "ok") & (x.idtask != REMOVED_TASK)].drop_duplicates("idtograde")
    x["y"] = (x.actual / x.maxpoints).clip(0, 1)
    x["s"] = (x.grader / x.maxpoints).clip(0, 1)
    return x


def metrics(x):
    if len(x) < 3:
        return len(x), np.nan, np.nan
    return len(x), 100 * np.sqrt(((x.s - x.y) ** 2).mean()), icc21(x.y.values, x.s.values)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--results-dir", required=True)
    ap.add_argument("--out", default="sa_tables.xlsx")
    a = ap.parse_args()

    data = {(c, alg): load(a.results_dir, CONF[c](alg)) for c in CONF for alg in ALGS}
    # ABU category 5 (one assignment) was not calibrated institution-specifically
    data = {k: (v[~((v.tasksourceid == 2) & (v.pool == 5))] if k[0] == "inst" else v) for k, v in data.items()}

    def row(sel, conf, label):
        out = [label]
        for alg in ALGS:
            n, rmse, icc = metrics(sel(data[(conf, alg)]))
            out += [n, round(rmse, 2), round(icc, 3)]
        return out

    tables = {
        "Table S1 whole dataset": [row(lambda x: x, "whole", "All")],
        "Table S2 shared categories": [row(lambda x, p=p: x[x.pool == p], "shared", CAT[p]) for p in range(1, 11)]
                                      + [row(lambda x: x, "shared", "All")],
        "Table S3 FER inst-specific": [row(lambda x, p=p: x[(x.pool == p) & (x.tasksourceid == 1)], "inst", CAT[p])
                                       for p in (2, 4, 5, 6, 7, 8, 9)]
                                      + [row(lambda x: x[x.tasksourceid == 1], "inst", "All")],
        "Table S4 ABU inst-specific": [row(lambda x, p=p: x[(x.pool == p) & (x.tasksourceid == 2)], "inst", CAT[p])
                                       for p in (1, 2, 3, 4, 6, 7, 8, 9, 10)]
                                      + [row(lambda x: x[x.tasksourceid == 2], "inst", "All")],
    }
    t4 = []
    for inst, name in ((1, "FER"), (2, "ABU")):
        for c in CONF:
            t4.append(row(lambda x, i=inst: x[x.tasksourceid == i], c, f"{name} {c}: all submissions"))
            t4.append(row(lambda x, i=inst: x[(x.tasksourceid == i) & (x.subset == "test")], c, f"{name} {c}: test assignments"))
            if inst == 1:
                t4.append(row(lambda x: x[(x.tasksourceid == 1) & x.idtask.isin(COMMON_TEST_FER)], c,
                              f"FER {c}: common test assignments"))
    t4.append(row(lambda x: x, "inst", "Both inst: all submissions"))
    t4.append(row(lambda x: x[x.subset == "test"], "inst", "Both inst: test assignments"))
    tables["Table 4 summary"] = t4

    cols = ["Row"] + [f"{m}_{alg.upper()}" for alg in ALGS for m in ("n", "RMSE", "ICC")]
    pd.set_option("display.width", 250)
    with pd.ExcelWriter(a.out) as w:
        for name, rows in tables.items():
            df = pd.DataFrame(rows, columns=cols)
            print(f"\n== {name}\n{df.to_string(index=False)}")
            df.to_excel(w, sheet_name=name[:31], index=False)
    print(f"\nSaved {a.out}")


if __name__ == "__main__":
    main()
