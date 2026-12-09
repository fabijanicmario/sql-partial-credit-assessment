#!/usr/bin/env python3
"""
check_status.py - provjera trenutnog stanja PSO/BO pokretanja, bilo dok traje bilo izmedju pokretanja.

Cita samo checkpoint/bazu (nikad ne pokrece runner), pa je sigurno pozvati u bilo kojem trenutku,
ukljucujuci dok je pso_search.py/bo_search.py aktivno pokrenut u drugom prozoru.

Upotreba:
    py check_status.py --run-id pso_r2_pool1                 # auto-detekcija PSO ili BO
    py check_status.py --run-id bo_seed42 --out-dir ./output
    py check_status.py --all --out-dir ./output               # pregled svih run-id-eva u out-dir
"""
import argparse
import json
import pickle
import sqlite3
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def find_runs(out_dir: Path):
    """Vraca listu (run_id, vrsta) pronadjenu po checkpoint/.db datotekama u out_dir."""
    runs = []
    for p in out_dir.glob("*_ga_checkpoint.pkl"):
        runs.append((p.name[: -len("_ga_checkpoint.pkl")], "ga"))
    for p in out_dir.glob("*_checkpoint.pkl"):
        if p.name.endswith("_ga_checkpoint.pkl"):
            continue  # vec obradjeno gore (GA koristi drugi sufiks upravo da se ne pomijesa s PSO-om)
        runs.append((p.name[: -len("_checkpoint.pkl")], "pso"))
    for p in out_dir.glob("*.db"):
        runs.append((p.stem, "bo"))
    return sorted(runs)


def show_pso(run_id: str, out_dir: Path, target_iterations_hint=None):
    ckpt = out_dir / f"{run_id}_checkpoint.pkl"
    if not ckpt.exists():
        print(f"  Nema checkpointa: {ckpt} (jos nije pokrenuto niti jednom)")
        return
    import pso_search  # potrebno da pickle moze razrijesiti klasu Swarm
    # Kad se pso_search.py pokrene izravno (python pso_search.py), Python klasu Swarm
    # sprema pod modulom '__main__', a ne 'pso_search'. Ovdje je check_status.py taj
    # koji je '__main__', pa preusmjeravamo referencu da pickle.load uspije.
    import __main__ as _main_module
    _main_module.Swarm = pso_search.Swarm
    with open(ckpt, "rb") as f:
        swarm = pickle.load(f)
    n = len(swarm.positions)
    print(f"  Vrsta: PSO | cestica: {n} | zavrsenih iteracija: {swarm.iteration}")
    print(f"  Trenutno globalno najbolji MSE_train: {swarm.global_best_mse}")
    if swarm.history:
        print("  Povijest (iteracija, best_fitness, best_MSE_train, uspjesnih/ukupno):")
        for row in swarm.history:
            if len(row) == 5:
                it, fit, mse, ok, tot = row
                print(f"    {it:>3}: fitness={fit:.4f}  MSE={mse}  ({ok}/{tot} uspjesno)")
            else:
                it, fit, mse = row
                print(f"    {it:>3}: fitness={fit:.4f}  MSE={mse}")
    summary = out_dir / f"{run_id}_summary.txt"
    if summary.exists():
        print(f"  ZAVRSENO - sazetak: {summary}")
    else:
        print(f"  Jos nije zavrseno. Nastavak: py pso_search.py --run-id {run_id} ...")


def show_ga(run_id: str, out_dir: Path):
    ckpt = out_dir / f"{run_id}_ga_checkpoint.pkl"
    if not ckpt.exists():
        print(f"  Nema checkpointa: {ckpt} (jos nije pokrenuto niti jednom)")
        return
    import pygad
    # pygad.load zahtijeva da se putanja preda BEZ '.pkl' (sam ga dodaje)
    ga_instance = pygad.load(str(ckpt.with_suffix("")))
    history = getattr(ga_instance, "gen_history", [])
    best_gen_fit = history[-1][1] if history else None
    best_gen_mse = history[-1][2] if history else None
    print(f"  Vrsta: GA | populacija: {ga_instance.sol_per_pop} | zavrsenih generacija: {ga_instance.generations_completed}")
    print(f"  Najbolji fitness/MSE u zadnjoj zavrsenoj generaciji: fitness={best_gen_fit}  MSE≈{best_gen_mse}")
    if history:
        print("  Povijest (generacija, best_fitness, best_MSE_train≈):")
        for row in history:
            gen, fit, mse = row
            print(f"    {gen:>3}: fitness={fit:.4f}  MSE≈{mse}")
    summary = out_dir / f"{run_id}_summary.txt"
    if summary.exists():
        print(f"  ZAVRSENO - sazetak: {summary}")
    else:
        print(f"  Jos nije zavrseno. Nastavak: py ga_search.py --run-id {run_id} ...")


def show_bo(run_id: str, out_dir: Path):
    db = out_dir / f"{run_id}.db"
    if not db.exists():
        print(f"  Nema baze: {db} (jos nije pokrenuto niti jednom)")
        return
    import optuna
    from optuna.trial import TrialState
    # read-only spajanje - sigurno cak i dok drugi proces upisuje (SQLite dopusta usporedno citanje)
    study = optuna.load_study(study_name=run_id, storage=f"sqlite:///{db}")
    completed = [t for t in study.trials if t.state == TrialState.COMPLETE]
    pruned = [t for t in study.trials if t.state == TrialState.PRUNED]
    print(f"  Vrsta: BO | zavrsenih trialova: {len(completed)} (+{len(pruned)} neuspjelih/preskocenih)")
    if completed:
        best = min(completed, key=lambda t: t.value)
        print(f"  Trenutno najbolji MSE_train: {best.value} (trial {best.number})")
        print("  Zadnjih 5 zavrsenih trialova (broj, MSE):")
        for t in sorted(completed, key=lambda t: t.number)[-5:]:
            print(f"    {t.number:>4}: {t.value}")
    summary = out_dir / f"{run_id}_summary.txt"
    if summary.exists():
        print(f"  ZAVRSENO - sazetak: {summary}")
    else:
        print(f"  Jos nije zavrseno. Nastavak: py bo_search.py --run-id {run_id} ...")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--run-id", help="run-id koji se provjerava (ostavite prazno uz --all)")
    ap.add_argument("--kind", choices=["pso", "bo", "ga"], default=None, help="prisili vrstu (inace auto-detekcija)")
    ap.add_argument("--out-dir", default=str(HERE / "output"))
    ap.add_argument("--all", action="store_true", help="prikazi sve run-id-eve pronadjene u out-dir")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    if not out_dir.exists():
        sys.exit(f"Direktorij ne postoji: {out_dir}")

    if args.all:
        runs = find_runs(out_dir)
        if not runs:
            print(f"Nema pronadjenih pokretanja u {out_dir}")
            return
        for run_id, kind in runs:
            print(f"\n=== {run_id} ===")
            {"pso": show_pso, "bo": show_bo, "ga": show_ga}[kind](run_id, out_dir)
        return

    if not args.run_id:
        sys.exit("Potreban je --run-id (ili --all za pregled svih).")

    kind = args.kind
    if kind is None:
        if (out_dir / f"{args.run_id}_ga_checkpoint.pkl").exists():
            kind = "ga"
        elif (out_dir / f"{args.run_id}_checkpoint.pkl").exists():
            kind = "pso"
        elif (out_dir / f"{args.run_id}.db").exists():
            kind = "bo"
        else:
            sys.exit(f"Ne mogu pronaci ni checkpoint ni bazu za run-id '{args.run_id}' u {out_dir}")

    print(f"=== {args.run_id} ===")
    {"pso": show_pso, "bo": show_bo, "ga": show_ga}[kind](args.run_id, out_dir)


if __name__ == "__main__":
    main()
