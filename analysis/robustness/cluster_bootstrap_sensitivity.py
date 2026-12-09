"""
Analiza osjetljivosti: paired bootstrap razlika ICC(2,1) na razini RJEŠENJA
(kao u radu) i na razini ZADATKA (cluster bootstrap), za jednu instituciju.

Ulaz (iz izlaznih foldera hibridnih skripti, podfolder bez_rucnog_pregleda):
  --h1    <o>_scores.csv prve hibridne metode   (stupac oof_score)
  --h2    <o>_scores.csv druge hibridne metode  (stupac oof_score)
  --h3    <o>_scores.csv treće hibridne metode  (stupac finalpercentage) [opcionalno]
  --input ulazni CSV hibrida s idtask (npr. hyb_ts1_..._DA_binaran.csv)
          [opcionalno ako --h3 sadrži idtask]

Cluster bootstrap: u svakom od 10.000 ponavljanja izvlače se ZADACI (idtask)
s ponavljanjem, a uzimaju se sva rješenja izvučenih zadataka; za oba
uspoređena pristupa koriste se ista rješenja (paired). Seed 42, 95% percentilni CI.

Pokretanje (primjer za FER):
  python cluster_bootstrap_sensitivity.py --h1 ".../hybrid_1/ts1/v7/bez_rucnog_pregleda/summary_scores.csv"
      --h2 ".../hybrid_2/ts1/v7/bez_rucnog_pregleda/summary_scores.csv"
      --h3 ".../hybrid_3/v4_DA_binaran/bez_rucnog_pregleda/..._scores.csv"
      --input ".../data/hyb_ts1_novih_random_500_v3_PSO_DA_binaran.csv" --out fer_cluster_bootstrap.csv
"""
import argparse

import numpy as np
import pandas as pd

N_BOOT, SEED = 10_000, 42


def read_any(path):
    for sep, dec in ((";", ","), (",", ".")):
        try:
            df = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
            if df.shape[1] > 3:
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
    return (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--h1", required=True)
    ap.add_argument("--h2", required=True)
    ap.add_argument("--h3")
    ap.add_argument("--input")
    ap.add_argument("--out", default="cluster_bootstrap.csv")
    ap.add_argument("--n-boot", type=int, default=N_BOOT)
    a = ap.parse_args()

    base = read_any(a.h1)[["idtograde", "Teacher_score", "DA_score", "SA_score",
                           "LLM_score", "oof_score"]].rename(columns={"oof_score": "H1"})
    h2 = read_any(a.h2)[["idtograde", "oof_score"]].rename(columns={"oof_score": "H2"})
    d = base.merge(h2, on="idtograde")
    methods = {"DA": "DA_score", "SA": "SA_score", "LLM": "LLM_score",
               "Hybrid 1": "H1", "Hybrid 2": "H2"}
    task_src = None
    if a.h3:
        h3 = read_any(a.h3)
        cols = ["idtograde", "finalpercentage"] + (["idtask"] if "idtask" in h3 else [])
        h3 = h3[cols].rename(columns={"finalpercentage": "H3"})
        if h3["H3"].max() > 1.5:
            h3["H3"] = h3["H3"] / 100.0
        h3["H3"] = h3["H3"].clip(0, 1)
        d = d.merge(h3, on="idtograde")
        methods["Hybrid 3"] = "H3"
        if "idtask" in d:
            task_src = "h3"
    if task_src is None:
        if not a.input:
            raise SystemExit("Potreban je --input s idtask (ili --h3 koji ga sadrži).")
        src = read_any(a.input)[["idtograde", "idtask"]]
        d = d.merge(src, on="idtograde")
    d = d.dropna()

    y = d["Teacher_score"].to_numpy(float)
    g = d["idtask"].to_numpy()
    tasks = np.unique(g)
    members = {t: np.flatnonzero(g == t) for t in tasks}
    n = len(d)
    print(f"n = {n} rješenja, {len(tasks)} zadataka "
          f"(medijan {int(np.median([len(v) for v in members.values()]))} rješenja po zadatku)")

    hybrids = [m for m in methods if m.startswith("Hybrid")]
    pairs = [(h, b) for h in hybrids for b in ("DA", "SA", "LLM")]
    pairs += [(hybrids[i], hybrids[j]) for i in range(len(hybrids)) for j in range(i)]

    X = {m: d[c].to_numpy(float) for m, c in methods.items()}
    r_sub = np.random.default_rng(SEED)
    r_clu = np.random.default_rng(SEED)
    sub = {p: np.empty(a.n_boot) for p in pairs}
    clu = {p: np.empty(a.n_boot) for p in pairs}
    for b in range(a.n_boot):
        ix = r_sub.integers(0, n, n)
        jx = np.concatenate([members[t] for t in r_clu.choice(tasks, len(tasks), replace=True)])
        icc_s = {m: icc21(y[ix], X[m][ix]) for m in methods}
        icc_c = {m: icc21(y[jx], X[m][jx]) for m in methods}
        for p in pairs:
            sub[p][b] = icc_s[p[0]] - icc_s[p[1]]
            clu[p][b] = icc_c[p[0]] - icc_c[p[1]]

    rows = []
    for p in pairs:
        point = icc21(y, X[p[0]]) - icc21(y, X[p[1]])
        s_lo, s_hi = np.percentile(sub[p], [2.5, 97.5])
        c_lo, c_hi = np.percentile(clu[p], [2.5, 97.5])
        rows.append({
            "Comparison": f"{p[0]} − {p[1]}", "Delta ICC": round(point, 3),
            "Submission-level 95% CI": f"[{s_lo:.3f}, {s_hi:.3f}]",
            "Reliable (submission)": s_lo > 0 or s_hi < 0,
            "Assignment-level 95% CI": f"[{c_lo:.3f}, {c_hi:.3f}]",
            "Reliable (assignment)": c_lo > 0 or c_hi < 0,
        })
    out = pd.DataFrame(rows)
    pd.set_option("display.width", 220)
    print(out.to_string(index=False))
    out.to_csv(a.out, index=False, encoding="utf-8-sig")
    print(f"\nSpremljeno: {a.out}")


if __name__ == "__main__":
    main()