"""Table 11: mean teacher, arbiter, SA and LLM scores and the arbiter's MBE and RMSE by DA outcome.

Input: arbiter output of services/llm-arbiter (one file per institution), columns
Teacher_score, DA_score, SA_score, LLM_score, finalpercentage (0-1 or 0-100).

Usage:
  python hybrid3_by_da_outcome.py --fer Hybrid_3_final_decision_FER_DA_binaran.csv \
                                  --abu Hybrid_3_final_decision_ABU_DA_binaran.csv --out table11.csv
"""
import argparse

import numpy as np
import pandas as pd


def load(path):
    for sep, dec in ((";", ","), (",", ".")):
        try:
            d = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
            if {"Teacher_score", "DA_score", "SA_score", "LLM_score", "finalpercentage"} <= set(d.columns):
                break
        except Exception:
            continue
    else:
        raise SystemExit(f"{path}: required columns not found")
    for c in ("Teacher_score", "DA_score", "SA_score", "LLM_score", "finalpercentage"):
        d[c] = pd.to_numeric(d[c], errors="coerce")
    if d.finalpercentage.max() > 1.5:
        d["finalpercentage"] /= 100
    return d


def row(inst, label, s):
    e = (s.finalpercentage - s.Teacher_score) * 100
    return {"Institution": inst, "Subset": label, "n": len(s), "Teacher": round(s.Teacher_score.mean(), 2),
            "Arbiter": round(s.finalpercentage.mean(), 2), "SA": round(s.SA_score.mean(), 2),
            "LLM": round(s.LLM_score.mean(), 2), "MBE": round(e.mean(), 2), "RMSE": round(np.sqrt((e ** 2).mean()), 2)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fer", required=True)
    ap.add_argument("--abu", required=True)
    ap.add_argument("--out", default="table11_arbiter_by_da.csv")
    a = ap.parse_args()
    rows = []
    for inst, path in (("FER", a.fer), ("ABU", a.abu)):
        d = load(path)
        da0 = d[d.DA_score == 0]
        rows += [row(inst, "All submissions", d), row(inst, "DA = 0", da0),
                 row(inst, "DA = 0, SA >= 0.80, LLM >= 0.80", da0[(da0.SA_score >= .8) & (da0.LLM_score >= .8)]),
                 row(inst, "DA = 0, SA >= 0.80, LLM < 0.50", da0[(da0.SA_score >= .8) & (da0.LLM_score < .5)]),
                 row(inst, "DA = 1", d[d.DA_score == 1])]
    t = pd.DataFrame(rows)
    print(t.to_string(index=False))
    t.to_csv(a.out, index=False)


if __name__ == "__main__":
    main()
