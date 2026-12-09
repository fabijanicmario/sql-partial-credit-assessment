"""
Hibridne metode na ODVOJENIM (held-out) zadacima kalibracije SA.

Za jednu instituciju računa RMSE, MAE, MBE i ICC(2,1) [95% CI] za DA, SA, LLM
i hibride 1-3 posebno na:
  - svim rješenjima uzorka (kao u radu),
  - rješenjima zadataka koji su bili u SKUPU ZA UČENJE pri kalibraciji SA,
  - rješenjima zadataka koji su bili u TESTNOM skupu pri kalibraciji SA.
Na testnom podskupu računa i paired bootstrap razliku ICC(2,1) svakog hibrida
prema svakoj individualnoj metodi (SA, LLM, DA) (na razini rješenja i na razini zadatka;
10.000 ponavljanja, seed 42, 95% percentilni CI).

Ulaz:
  --h1     summary_scores.csv prve hibridne metode   (stupac oof_score)
  --h2     summary_scores.csv druge hibridne metode  (stupac oof_score)
  --h3     <o>_scores.csv treće hibridne metode       (stupac finalpercentage) [opcionalno]
  --input  ulazni CSV hibrida s idtask (hyb_ts1_..._DA_binaran.csv)
  --split  split koji je korišten za kalibraciju SA te institucije
           (stupac s ID-em zadatka: idtask / taskid / task_id;
            stupac s oznakom skupa: split / set / subset / role, vrijednosti train/test)
           FER: split institucijske kalibracije (generiran samo iz FER rješenja)
           ABU: zajednički split
  --out    izlazni CSV (default heldout_eval.csv)

Primjer (Git Bash):
  B="."
  python heldout_hybrid_eval.py --h1 "$B/hybrid_1/ts1/v7/bez_rucnog_pregleda/summary_scores.csv" \
      --h2 "$B/hybrid_2/ts1/v7/bez_rucnog_pregleda/summary_scores.csv" \
      --h3 "$B/hybrid_3/.../..._scores.csv" \
      --input "$B/data/hyb_ts1_novih_random_500_v3_PSO_DA_binaran.csv" \
      --split "$B/split/split_tasks_FER.csv" --out fer_heldout.csv
"""
import argparse

import numpy as np
import pandas as pd
from scipy import stats

N_BOOT, SEED = 10_000, 42


def read_any(path):
    for sep, dec in ((";", ","), (",", ".")):
        try:
            df = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
            if df.shape[1] > 1:
                return df
        except Exception:
            pass
    raise ValueError(f"Ne mogu pročitati {path}")


def icc21(y, x):
    M = np.column_stack([y, x]).astype(float)
    n, k = M.shape
    gm = M.mean()
    msr = k * ((M.mean(1) - gm) ** 2).sum() / (n - 1)
    msc = n * ((M.mean(0) - gm) ** 2).sum() / (k - 1)
    mse = ((M - M.mean(1, keepdims=True) - M.mean(0, keepdims=True) + gm) ** 2).sum() \
        / ((n - 1) * (k - 1))
    return msr, msc, mse, (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)


def icc21_ci(y, x, alpha=0.05):
    """ICC(2,1) i 95% CI (McGraw & Wong, 1996)."""
    n, k = len(y), 2
    msr, msc, mse, r = icc21(y, x)
    a = k * r / (n * (1 - r))
    b = 1 + k * r * (n - 1) / (n * (1 - r))
    v = (a * msc + b * mse) ** 2 / ((a * msc) ** 2 / (k - 1) + (b * mse) ** 2 / ((n - 1) * (k - 1)))
    fl = stats.f.ppf(1 - alpha / 2, n - 1, v)
    fu = stats.f.ppf(1 - alpha / 2, v, n - 1)
    lo = n * (msr - fl * mse) / (fl * (k * msc + (k * n - k - n) * mse) + n * msr)
    hi = n * (fu * msr - mse) / (k * msc + (k * n - k - n) * mse + n * fu * msr)
    return r, lo, hi


def find_col(df, names):
    low = {c.lower(): c for c in df.columns}
    for n in names:
        if n in low:
            return low[n]
    raise SystemExit(f"U split datoteci nema stupca {names}; stupci su {list(df.columns)}")


def load(a):
    d = read_any(a.h1)[["idtograde", "Teacher_score", "DA_score", "SA_score",
                        "LLM_score", "oof_score"]].rename(columns={"oof_score": "H1"})
    d = d.merge(read_any(a.h2)[["idtograde", "oof_score"]].rename(columns={"oof_score": "H2"}),
                on="idtograde")
    methods = {"DA": "DA_score", "SA": "SA_score", "LLM": "LLM_score",
               "Hybrid 1": "H1", "Hybrid 2": "H2"}
    if a.h3:
        h3 = read_any(a.h3)[["idtograde", "finalpercentage"]].rename(columns={"finalpercentage": "H3"})
        if h3["H3"].max() > 1.5:
            h3["H3"] = h3["H3"] / 100.0
        h3["H3"] = h3["H3"].clip(0, 1)
        d = d.merge(h3, on="idtograde")
        methods["Hybrid 3"] = "H3"
    d = d.merge(read_any(a.input)[["idtograde", "idtask"]], on="idtograde")

    sp = read_any(a.split)
    tc = find_col(sp, ["idtask", "taskid", "task_id", "id_task", "task"])
    sc = find_col(sp, ["split", "set", "subset", "role", "partition"])
    sp = sp[[tc, sc]].drop_duplicates().rename(columns={tc: "idtask", sc: "set"})
    sp["set"] = sp["set"].astype(str).str.strip().str.lower()
    sp["set"] = sp["set"].replace({"training": "train", "tr": "train", "testing": "test",
                                   "te": "test", "val": "test", "validation": "test", "holdout": "test"})
    d = d.merge(sp, on="idtask", how="left")
    miss = d["set"].isna().sum()
    if miss:
        print(f"[UPOZORENJE] {miss} rješenja nema zadatak u split datoteci; isključena iz train/test podskupova.")
    return d, methods


def metrics_table(d, methods):
    rows = []
    subsets = [("All", d), ("Training assignments", d[d["set"] == "train"]),
               ("Test assignments", d[d["set"] == "test"])]
    for label, s in subsets:
        y = s["Teacher_score"].to_numpy(float)
        for m, c in methods.items():
            x = s[c].to_numpy(float)
            e = (x - y) * 100
            r, lo, hi = icc21_ci(y, x)
            rows.append({"Subset": label, "Assignments": s["idtask"].nunique(), "n": len(s),
                         "Method": m, "RMSE": round(np.sqrt((e ** 2).mean()), 2),
                         "MAE": round(np.abs(e).mean(), 2), "MBE": round(e.mean(), 2),
                         "ICC(2,1)": round(r, 3), "95% CI": f"[{lo:.3f}, {hi:.3f}]"})
    return pd.DataFrame(rows)


def boot_table(s, methods, n_boot):
    y = s["Teacher_score"].to_numpy(float)
    X = {m: s[c].to_numpy(float) for m, c in methods.items()}
    base = {m: icc21(y, X[m])[3] for m in ("DA", "SA", "LLM")}
    best = max(base, key=base.get)
    hybrids = [m for m in methods if m.startswith("Hybrid")]
    pairs = [(h, b) for h in hybrids for b in ("SA", "LLM", "DA")]
    g = s["idtask"].to_numpy()
    tasks = np.unique(g)
    members = {t: np.flatnonzero(g == t) for t in tasks}
    n = len(s)
    r1, r2 = np.random.default_rng(SEED), np.random.default_rng(SEED)
    sub = {p: np.empty(n_boot) for p in pairs}
    clu = {p: np.empty(n_boot) for p in pairs}
    need = set(hybrids) | {"SA", "LLM", "DA"}
    for b in range(n_boot):
        ix = r1.integers(0, n, n)
        jx = np.concatenate([members[t] for t in r2.choice(tasks, len(tasks), replace=True)])
        ia = {m: icc21(y[ix], X[m][ix])[3] for m in need}
        ic = {m: icc21(y[jx], X[m][jx])[3] for m in need}
        for p in pairs:
            sub[p][b] = ia[p[0]] - ia[p[1]]
            clu[p][b] = ic[p[0]] - ic[p[1]]
    rows = []
    for p in pairs:
        pt = icc21(y, X[p[0]])[3] - icc21(y, X[p[1]])[3]
        sl, sh = np.percentile(sub[p], [2.5, 97.5])
        cl, ch = np.percentile(clu[p], [2.5, 97.5])
        rows.append({"Comparison (test assignments)": f"{p[0]} − {p[1]}", "Delta ICC": round(pt, 3),
                     "Submission-level 95% CI": f"[{sl:.3f}, {sh:.3f}]", "Reliable (sub.)": sl > 0 or sh < 0,
                     "Assignment-level 95% CI": f"[{cl:.3f}, {ch:.3f}]", "Reliable (assign.)": cl > 0 or ch < 0})
    return pd.DataFrame(rows), best


def main():
    ap = argparse.ArgumentParser()
    for k in ("--h1", "--h2", "--input", "--split"):
        ap.add_argument(k, required=True)
    ap.add_argument("--h3")
    ap.add_argument("--out", default="heldout_eval.csv")
    ap.add_argument("--n-boot", type=int, default=N_BOOT)
    a = ap.parse_args()

    d, methods = load(a)
    d = d.dropna(subset=list(methods.values()) + ["Teacher_score"])
    pd.set_option("display.width", 220)
    pd.set_option("display.max_rows", 200)

    mt = metrics_table(d, methods)
    print(mt.to_string(index=False))
    bt, best = boot_table(d[d["set"] == "test"], methods, a.n_boot)
    print(f"\nNajbolja individualna metoda na testnim zadacima (po ICC): {best}")
    print(bt.to_string(index=False))

    mt.to_csv(a.out, index=False, encoding="utf-8-sig")
    bt.to_csv(a.out.replace(".csv", "_bootstrap.csv"), index=False, encoding="utf-8-sig")
    print(f"\nSpremljeno: {a.out} i {a.out.replace('.csv', '_bootstrap.csv')}")


if __name__ == "__main__":
    main()