#!/usr/bin/env python3
"""
make_split.py - fiksna podjela ZADATAKA na train/test (stratificirano po poolu i izvoru).

Ulaz: CSV s jednim retkom po rjesenju, iz ovog upita (PostgreSQL):

    SELECT tograde.idtograde, tograde.taskid AS idtask, tograde.studentid,
           taskpool.idtaskpool AS pool, task.tasksourceid, task.engineid,
           (tograde.teachergradedpoints IS NULL) AS teacher_null
    FROM tograde
    INNER JOIN task ON tograde.taskid = task.idtask
    INNER JOIN taskconfig ON taskconfig.idtaskconfig = task.taskconfigid
    INNER JOIN taskpool ON taskpool.idtaskpool = taskconfig.taskpoolid
    WHERE tograde.studentsolution IS NOT NULL
    ORDER BY tograde.idtograde;

Obavezni stupci: idtograde, idtask, studentid, pool, tasksourceid.
Opcionalni: teacher_null (t/f), engineid.

Izlaz (u --out-dir): split_tasks.csv, split_meta.json, plus izvjestaj na ekranu.

Pravila:
  * cijeli zadatak je ili u treningu ili u testu (nikad oboje);
  * stratum = (pool, tasksourceid); u svakom stratumu koji ima >= 2 zadatka
    barem jedan zadatak ostaje u treningu i barem jedan ide u test;
  * stratumi s jednim zadatkom idu u trening (ne mogu se podijeliti);
  * udio TEST-a se mjeri u RJESENJIMA (ne u zadacima);
  * rezultat je potpuno odreden ulazom, --seed i --attempts.
"""
import argparse
import csv
import hashlib
import json
import os
import random
import sys
from collections import defaultdict, Counter


def truthy(s):
    return str(s).strip().lower() in ("t", "true", "1", "yes")


def load(path, exclude_null_teacher):
    required = {"idtograde", "idtask", "studentid", "pool", "tasksourceid"}
    rows, dropped = [], 0
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        missing = required - set(reader.fieldnames or [])
        if missing:
            sys.exit(f"Nedostaju stupci u CSV-u: {sorted(missing)}")
        has_null = "teacher_null" in (reader.fieldnames or [])
        for r in reader:
            if exclude_null_teacher and has_null and truthy(r["teacher_null"]):
                dropped += 1
                continue
            rows.append(r)
    if exclude_null_teacher and not has_null:
        print("UPOZORENJE: --exclude-null-teacher zadan, ali nema stupca teacher_null.")
    return rows, dropped


def split_stratum(tasks, sizes, target, rng):
    """Vraca skup test-zadataka za jedan stratum (tasks = sortirana lista id-jeva)."""
    if len(tasks) < 2:
        return set()
    order = tasks[:]
    rng.shuffle(order)
    total = sum(sizes[t] for t in order)
    best_k, best_dev, cum = 1, None, 0
    for k in range(1, len(order)):  # test = prvih k; barem jedan ostaje u treningu
        cum += sizes[order[k - 1]]
        dev = abs(cum / total - target)
        if best_dev is None or dev < best_dev:
            best_k, best_dev = k, dev
    return set(order[:best_k])


def score(test_set, strata, sizes, target, n_total):
    test_n = sum(sizes[t] for t in test_set)
    overall = abs(test_n / n_total - target)
    strat_dev = 0.0
    for ts in strata.values():
        if len(ts) < 2:
            continue
        n_s = sum(sizes[t] for t in ts)
        t_s = sum(sizes[t] for t in ts if t in test_set)
        strat_dev += abs(t_s / n_s - target) * n_s / n_total
    return overall + 0.5 * strat_dev


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("input_csv")
    ap.add_argument("--out-dir", default=".")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--attempts", type=int, default=2000)
    ap.add_argument("--test-share", type=float, default=0.30, help="ciljani udio rjesenja u testu")
    ap.add_argument("--exclude-null-teacher", action="store_true",
                    help="izbaci rjesenja bez bodova nastavnika (runner ih inace broji kao 0)")
    args = ap.parse_args()

    rows, dropped = load(args.input_csv, args.exclude_null_teacher)
    if not rows:
        sys.exit("Nema redaka.")

    # agregacija po zadatku
    info, sizes = {}, Counter()
    for r in rows:
        t = int(r["idtask"])
        key = (int(r["pool"]), int(r["tasksourceid"]))
        if t in info and info[t] != key:
            sys.exit(f"Zadatak {t} ima vise razlicitih (pool, izvor) parova: {info[t]} i {key}")
        info[t] = key
        sizes[t] += 1

    strata = defaultdict(list)
    for t in sorted(info):
        strata[info[t]].append(t)
    strata = dict(sorted(strata.items()))
    n_total = len(rows)

    # trazenje podjele: najbolja od --attempts nasumicnih (seedano)
    rng = random.Random(args.seed)
    best, best_score = None, None
    for _ in range(args.attempts):
        test = set()
        for key, ts in strata.items():
            test |= split_stratum(ts, sizes, args.test_share, rng)
        sc = score(test, strata, sizes, args.test_share, n_total)
        if best_score is None or sc < best_score:
            best, best_score = test, sc
    test = best

    # provjera: nikad isti zadatak u oba skupa (po konstrukciji, ali eksplicitno)
    train = set(info) - test
    assert not (train & test)

    # izlaz
    os.makedirs(args.out_dir, exist_ok=True)
    out_csv = os.path.join(args.out_dir, "split_tasks.csv")
    with open(out_csv, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["idtask", "pool", "tasksourceid", "n_solutions", "subset"])
        for t in sorted(info):
            w.writerow([t, info[t][0], info[t][1], sizes[t], "test" if t in test else "train"])

    with open(args.input_csv, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    n_test = sum(sizes[t] for t in test)
    meta = {
        "seed": args.seed, "attempts": args.attempts, "target_test_share": args.test_share,
        "achieved_test_share": round(n_test / n_total, 4), "score": round(best_score, 6),
        "input_sha256": sha, "exclude_null_teacher": args.exclude_null_teacher,
        "dropped_null_teacher": dropped,
        "tasks": len(info), "solutions": n_total,
        "train_tasks": len(train), "test_tasks": len(test),
        "train_solutions": n_total - n_test, "test_solutions": n_test,
    }
    with open(os.path.join(args.out_dir, "split_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    # izvjestaj
    print(f"Zadataka: {len(info)}, rjesenja: {n_total} (izbaceno zbog NULL bodova nastavnika: {dropped})")
    print(f"Trening: {len(train)} zadataka / {n_total - n_test} rjesenja | "
          f"Test: {len(test)} zadataka / {n_test} rjesenja ({n_test / n_total:.1%})\n")
    print(f"{'pool':>4} {'izvor':>5} | {'zad.tr':>6} {'zad.te':>6} | {'rj.tr':>6} {'rj.te':>6} | {'test%':>6}")
    unsplit = []
    for (pool, src), ts in strata.items():
        te = [t for t in ts if t in test]
        tr = [t for t in ts if t not in test]
        s_tr = sum(sizes[t] for t in tr)
        s_te = sum(sizes[t] for t in te)
        print(f"{pool:>4} {src:>5} | {len(tr):>6} {len(te):>6} | {s_tr:>6} {s_te:>6} | "
              f"{s_te / (s_tr + s_te):>6.1%}")
        if len(ts) < 2:
            unsplit.append((pool, src, s_tr + s_te))
    if unsplit:
        print("\nStratumi s jednim zadatkom (svi u treningu, nedijeljivi): " +
              ", ".join(f"pool {p}/izvor {s} ({n} rj.)" for p, s, n in unsplit))

    # curenje po studentu
    stud_train, stud_test = Counter(), Counter()
    for r in rows:
        (stud_test if int(r["idtask"]) in test else stud_train)[r["studentid"]] += 1
    both = set(stud_train) & set(stud_test)
    test_from_both = sum(stud_test[s] for s in both)
    print(f"\nStudenti: {len(set(stud_train) | set(stud_test))} ukupno, {len(both)} u oba skupa; "
          f"{test_from_both / max(n_test, 1):.1%} testnih rjesenja dolazi od studenata koji su i u treningu.")
    top_id, top_n = Counter(r["studentid"] for r in rows).most_common(1)[0]
    if top_n / n_total > 0.10:
        print(f"UPOZORENJE: studentid={top_id} ima {top_n / n_total:.1%} svih rjesenja "
              f"(moguca zadana vrijednost 1 = nepoznat student). Provjera curenja po studentu je nepouzdana.")


if __name__ == "__main__":
    main()
