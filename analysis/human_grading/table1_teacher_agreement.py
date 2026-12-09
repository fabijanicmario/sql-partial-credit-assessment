"""Table 1: agreement between teacher scores on the same 100 submissions, for all submissions and
by institution: RMSE (pp), MBE (pp) and ICC(2,1) [95% CI].

Input: CSV (';' separator, decimal comma) with tasksourceid (1 = FER, 2 = ABU) and the scores, on
the [0, 1] scale, of Teacher_1, Teacher_1tg (Teacher_1 two weeks later), Teacher_2 and Teacher_gs
(original exam scores; column Teacher_prcnt is accepted as well).

Usage: python table1_teacher_agreement.py --input "Random_100_graded - experts comparison.csv"
"""
import argparse
import os
import sys

import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from common.metrics import summary  # noqa: E402

PAIRS = [("Teacher_1", "Teacher_2"), ("Teacher_1tg", "Teacher_2"), ("Teacher_1", "Teacher_1tg"),
         ("Teacher_1", "Teacher_gs"), ("Teacher_1tg", "Teacher_gs"), ("Teacher_2", "Teacher_gs")]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", default="table1_teacher_agreement.csv")
    a = ap.parse_args()
    d = pd.read_csv(a.input, sep=";", decimal=",").rename(columns={"Teacher_prcnt": "Teacher_gs"})
    rows = []
    for r1, r2 in PAIRS:
        for label, s in (("All", d), ("FER", d[d.tasksourceid == 1]), ("ABU", d[d.tasksourceid == 2])):
            s = s[[r1, r2]].apply(pd.to_numeric, errors="coerce").dropna()
            s = s.apply(lambda c: c / 100 if c.max() > 1.5 else c)   # accept % or [0, 1]
            m = summary(s[r2].values, s[r1].values)   # error = r1 - r2
            rows.append({"Comparison": f"{r1} vs. {r2}", "Subset": label, **m})
    t = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print(t.to_string(index=False))
    t.to_csv(a.out, index=False)


if __name__ == "__main__":
    main()
