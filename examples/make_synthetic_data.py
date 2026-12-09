"""Generate a small SYNTHETIC dataset with the same file names and columns as the
real (non-public) data, so that every analysis script can be run end to end.

The numbers are random and carry no meaning; they only exercise the code.

Usage:
  python examples/make_synthetic_data.py --workdir example_run
  export SPC_WORKDIR=example_run      # scripts read $SPC_WORKDIR/data, write $SPC_WORKDIR/output
"""
import argparse
import os

import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
CATS = {1: "Simple SELECT", 2: "INNER JOIN", 3: "OUTER JOINS", 4: "Multiple JOINS", 5: "Complex JOINS",
        6: "Simple GROUP BY", 7: "Advanced GROUP BY", 8: "Subquery in SELECT", 9: "Subquery in WHERE",
        10: "Subquery in FROM"}


def teacher(n):
    """Bimodal teacher scores in [0, 1], rounded to quarter points of a 4-point task."""
    t = np.where(rng.random(n) < 0.45, 1.0, rng.beta(1.2, 1.8, n))
    return np.round(t * 4) / 4


def noisy(y, sd, bias=0.0):
    return np.clip(y + bias + rng.normal(0, sd, len(y)), 0, 1)


def submissions(n, inst):
    tasks = np.arange(1, 41) if inst == 1 else np.arange(101, 131)
    idtask = rng.choice(tasks, n)
    pool = (idtask % 10) + 1
    if inst == 1:  # FER has no assignments in categories 1, 3 and 10
        pool = np.where(np.isin(pool, [1, 3, 10]), 2, pool)
    y = teacher(n)
    return pd.DataFrame({"idtograde": np.arange(n) + (0 if inst == 1 else 100000), "idtask": idtask,
                         "pool": pool, "tasksourceid": inst, "Teacher_score": y})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workdir", default="example_run")
    a = ap.parse_args()
    data = os.path.join(a.workdir, "data")
    os.makedirs(data, exist_ok=True)

    w = lambda df, name, **kw: df.to_csv(os.path.join(data, name), index=False, **kw)  # noqa: E731
    semi = dict(sep=";", decimal=",")

    # --- human grading (100 submissions, several raters) -------------------------------
    h = submissions(100, 1)
    h["tasksourceid"] = rng.choice([1, 2], 100)
    y = h.Teacher_score.values
    hum = pd.DataFrame({"idtograde": h.idtograde, "tasksourceid": h.tasksourceid,
                        "Teacher_prcnt": y * 100, "Teacher_gs_run_6": noisy(y, .15) * 100,
                        "Teacher_1": noisy(y, .08) * 100, "Teacher_1tg": noisy(y, .07) * 100,
                        "Teacher_2": noisy(y, .10) * 100, "ChatGPT_prcnt": noisy(y, .2) * 100,
                        "Claude_prcnt": noisy(y, .15) * 100})
    w(hum, "Random_100_graded - experts comparison.csv", **semi)
    w(pd.DataFrame({"idtograde": h.idtograde, "tasksourceid": h.tasksourceid, "Teacher_gs": hum.Teacher_gs_run_6,
                    "Teacher_1": hum.Teacher_1, "Teacher_2": hum.Teacher_2}), "Random_100_graded.csv", **semi)

    # --- whole dataset: DA and SA ------------------------------------------------------
    full = pd.concat([submissions(1500, 1), submissions(900, 2)], ignore_index=True)
    y = full.Teacher_score.values
    da = (y >= 0.999).astype(int) * (rng.random(len(y)) < 0.9)
    w(pd.DataFrame({"idtograde": full.idtograde, "idtasksource": full.tasksourceid, "idtask": full.idtask,
                    "DA_score": da, "teacher_score": y}), "DA_za_analizu.csv")
    bins = pd.cut(y * 100, [-1, 20, 40, 60, 80, 101], right=False,
                  labels=["0–20", "20–40", "40–60", "60–80", "80–100"])
    inst = np.where(full.tasksourceid == 1, "FER", "ABU")
    fig = (pd.DataFrame({"institution": inst, "teacher_score_bin": bins, "da_score": da})
           .groupby(["institution", "teacher_score_bin", "da_score"], observed=False).size().rename("count").reset_index())
    fig["bin_order"] = fig.teacher_score_bin.cat.codes + 1
    fig["n_institution"] = fig.institution.map(pd.Series(inst).value_counts())
    fig["share_pct"] = 100 * fig["count"] / fig.n_institution
    w(fig, "DA_figure5_da_vs_teacher.csv")

    sa = pd.DataFrame({"idtograde": full.idtograde, "idtasksource": full.tasksourceid, "idtask": full.idtask,
                       "pool": full.pool, "train": rng.random(len(y)) < 0.7, "teacher_feedback": "",
                       "grader_feedback": "", "max_points": 4, "teacher_points": y * 4})
    for alg, sd in (("GA", .2), ("PSO", .19), ("BO", .21)):
        sa[f"SA_score_{alg}"] = noisy(y, sd, -.05)
    sa["gradergradedpoints"] = sa.SA_score_PSO * 4
    sa["teacher_score"] = y
    for name in ("SA_za_analizu_svi_zajedno.csv", "SA_za_analizu_po_kategorijama.csv",
                 "SA_za_analizu_po_kategorijama_i_institucijama.csv"):
        w(sa, name)

    # --- optimizer per-solution output (input of sa_tables_recompute.py) ---------------
    res = os.path.join(data, "optimizer_results")
    os.makedirs(res, exist_ok=True)
    test_tasks = set(rng.choice(full.idtask.unique(), 15, replace=False))
    base = pd.DataFrame({"status": "ok", "idtask": full.idtask, "idtograde": full.idtograde, "actual": y * 4,
                         "maxpoints": 4, "tasksourceid": full.tasksourceid, "pool": full.pool,
                         "subset": np.where(full.idtask.isin(test_tasks), "test", "train")})

    def dump(run, sel):
        for sub in ("train", "test"):
            x = base[sel & (base.subset == sub)].copy()
            x["grader"] = noisy(x.actual.values / 4, .2) * 4
            x.to_csv(os.path.join(res, f"{run}_best_{sub}_per_solution.csv"), index=False)

    for alg in ("ga", "pso", "bo"):
        dump(f"{alg}_pool_all_combined", base.idtask > 0)
        for p in range(1, 11):
            if p in (1, 3, 10):
                dump(f"{alg}_abu_pool{p}", (base.pool == p) & (base.tasksourceid == 2))
                continue
            dump(f"{alg}_pool{p}_combined", base.pool == p)
            dump(f"{alg}_fer_pool{p}", (base.pool == p) & (base.tasksourceid == 1))
            if p != 5:
                dump(f"{alg}_abu_pool{p}", (base.pool == p) & (base.tasksourceid == 2))

    # --- hybrid samples (500 per institution) ------------------------------------------
    for inst, tag in ((1, "FER"), (2, "ABU")):
        s = submissions(500, inst)
        y = s.Teacher_score.values
        s["DA_score"] = (y >= 0.999).astype(int)
        s["SA_score"] = noisy(y, .18, -.05)
        s["LLM_score"] = noisy(y, .2, .03)
        s["LLM_confidence"] = np.round(rng.uniform(.8, .99, len(y)), 2)
        w(s, f"hybrid_input_{tag}.csv")
        h3 = s.copy()
        h3["finalpercentage"] = np.round(noisy(y, .14) * 100, 1)
        h3["decisionbasis"] = "synthetic"
        w(h3, f"hybrid3_arbiter_output_{tag}.csv")
        tasks = s.idtask.unique()
        w(pd.DataFrame({"idtask": tasks, "subset": np.where(rng.random(len(tasks)) < .3, "test", "train")}),
          f"split_{tag}.csv")

    # --- LLM grading runs (input of llm_tables.py) -------------------------------------
    rows = []
    main_ids = pd.concat([submissions(400, 1), submissions(400, 2)], ignore_index=True)
    main_ids["institution"] = np.where(main_ids.tasksourceid == 1, "FER", "ABU")
    exp1 = main_ids.sample(100, random_state=1)

    def add(run, model, cfg, df, sd, **flags):
        y = df.Teacher_score.values
        for i, r in enumerate(df.itertuples()):
            llm = noisy(np.array([y[i]]), sd)[0]
            rows.append(dict(db_run=run, model=model, prompt_config=cfg, institution=r.institution,
                             togradeid=r.idtograde, idtask=r.idtask, category_no=r.pool, category=CATS[r.pool],
                             max_points=4, teacher_points=y[i] * 4, teacher_pct_capped=y[i] * 100,
                             llm_points=llm * 4, llm_pct=llm * 100,
                             llm_confidence=round(rng.uniform(.8, .99), 2),
                             in_exp1_100=flags.get("e1", False), in_exp2_10670=False,
                             in_main_dataset=flags.get("main", False)))

    # experiment 1: GPT-4.1 graded all 100 (run 7001); the other models graded 47 in runs 63/65/66
    # and the remaining 53 in runs 7063/7065/7066
    add(7001, "GPT-4.1", "1", exp1, .25, e1=True)
    for old, new, model, sd in ((63, 7063, "Gemini", .2), (65, 7065, "DeepSeek", .2), (66, 7066, "Claude", .18)):
        add(old, model, "1", exp1.iloc[:47], sd, e1=True)
        add(new, model, "1", exp1.iloc[47:], sd, e1=True)
    fer = main_ids[main_ids.institution == "FER"]
    for run, cfg, sd in ((3, "2-3", .2), (5, "4-5", .19), (7, "6-7", .18)):
        add(run, "GPT-4.1", cfg, fer, sd)
    add(1, "GPT-4.1", "1", fer, .25)
    add(50001, "DeepSeek", "8-9", fer, .15, main=True)
    add(500, "DeepSeek", "8-9", main_ids[main_ids.institution == "ABU"], .15, main=True)
    w(pd.DataFrame(rows), "LLM_grading_runs_for_paper.csv")
    print(f"Synthetic data written to {data}")


if __name__ == "__main__":
    main()
