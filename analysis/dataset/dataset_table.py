"""Table 3: number of assignments and student SQL submissions by assignment category and institution.

Input: LLM_grading_runs_for_paper.csv (the rows flagged in_main_dataset are the 9,998 submissions
of the main dataset, one per submission).

Usage: python dataset_table.py --input LLM_grading_runs_for_paper.csv --out table3_dataset.csv
"""
import argparse

import pandas as pd


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", default="table3_dataset.csv")
    a = ap.parse_args()
    d = pd.read_csv(a.input, low_memory=False)
    m = d[d.in_main_dataset].drop_duplicates("togradeid")
    g = (m.groupby(["category_no", "category", "institution"])
          .agg(assignments=("idtask", "nunique"), submissions=("togradeid", "size")).unstack("institution"))
    g.columns = [f"{inst} {what}" for what, inst in g.columns]
    g = g[[c for i in ("FER", "ABU") for c in g.columns if c.startswith(i)]].fillna(0).astype(int)
    g.loc[("", "Total"), :] = [m[m.institution == c.split()[0]].idtask.nunique() if "assign" in c
                               else (m.institution == c.split()[0]).sum() for c in g.columns]
    g = g.astype(int)
    print(g.to_string())
    g.to_csv(a.out)


if __name__ == "__main__":
    main()
