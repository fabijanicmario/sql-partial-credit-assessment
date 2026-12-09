#!/usr/bin/env python3
"""
bo_search.py - Bayesovska optimizacija (Optuna, TPE) za 26 parametara tezina ocjenjivaca.

Cilj je izravna minimizacija MSE_train (isti princip kao ga_static.py): BO NE vidi
validaciju/test tijekom pretrage. Test se racuna jednom na kraju, na najboljem trialu.

Checkpointing: koristi Optuna-ino ugradjeno trajno spremanje (SQLite baza, --storage).
Ponovno pokretanje ISTOM naredbom (isti --run-id) automatski nastavlja study gdje je stao -
nema potrebe za rucnim checkpointom. Sigurno je prekinuti proces u bilo kojem trenutku; jedini
gubitak je trial koji je bio u tijeku (evaluation.py-ev vlastiti keš i njega djelomicno stiti
ako je runner vec zavrsio, a Python proces je pao prije nego je Optuna zabiljezila trial).

Zadano: cilj 160 ukupno u jednom pokretanju (uskladeno s GA/PSO budzetom - 20x8=160 evaluacija
fitness funkcije kod sva tri algoritma, radi postene usporedbe).

Upotreba (ponoviti istu naredbu dok se ne ispise "Cilj dosegnut"):
    py bo_search.py --run-id bo_seed42
"""
import argparse
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluation import Evaluator, FatalEvaluationError, PARAM_NAMES, seed_everything, describe_mse  # noqa: E402

import optuna  # noqa: E402
from optuna.samplers import TPESampler  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--template", default=str(HERE.parent / "configs" / "config.template.static.json"))
    ap.add_argument("--runner", default=str(HERE.parent.parent / "calibration-runner"))
    ap.add_argument("--split", default=str(HERE.parent / "split" / "split_combined_all" / "split_tasks.csv"))
    ap.add_argument("--run-id", required=True, help="jedinstveni identifikator ovog pokretanja (npr. bo_seed42)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--target-trials", type=int, default=160,
                     help="ukupan broj trialova (budzet). Zadano 160 - usklajeno s GA/PSO (population/particles=20 x "
                          "generations/iterations=8 = 160) radi postene usporedbe (isti broj evaluacija fitness "
                          "funkcije kroz sva tri algoritma).")
    ap.add_argument("--trials-per-run", type=int, default=160, help="koliko trialova odraditi u OVOM pokretanju")
    ap.add_argument("--task-timeout-ms", type=int, default=300000)
    ap.add_argument("--worker-count", type=int, default=None,
                     help="broj paralelnih workera u runneru za OCJENJIVANJE RJESENJA unutar jedne evaluacije "
                          "(WORKER_COUNT u config.json). Zadano: None = runner sam odlucuje (trenutno 8). "
                          "Testiraj na jednom manjem poolu prije nego primijenis na cijeli FER skup.")
    ap.add_argument("--pools", type=int, nargs="+", default=None,
                     help="ogranici na navedene pool-ove (razina 2/3), npr. --pools 9. Zadano: cijeli skup.")
    ap.add_argument("--tasksources", type=int, nargs="+", default=None,
                     help="ogranici na navedene izvore zadataka (razina 3), npr. --tasksources 1. Zadano: svi izvori.")
    ap.add_argument("--tasks", type=int, nargs="+", default=None,
                     help="ogranici na TOCNE idtask vrijednosti (npr. --tasks 826 840) - rijetko koristeno, "
                          "za ciljane pod-eksperimente na par konkretnih zadataka. Za Level 2/3 koristiti "
                          "--pools/--tasksources, ne ovo.")
    ap.add_argument("--out-dir", default=str(HERE / "output"))
    ap.add_argument("--seed-defaults", action="store_true", default=True,
                     help="prvi trial koristi zadane tezine iz predloska (razuman pocetak); zadano ukljuceno")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    storage_path = out_dir / f"{args.run_id}.db"
    log_dir = out_dir / "evaluations"

    seed_everything(args.seed)
    ev = Evaluator(args.template, args.runner, args.split, algorithm="bo", seed=args.seed,
                   run_id=args.run_id, log_dir=str(log_dir), task_timeout_ms=args.task_timeout_ms,
                   worker_count=args.worker_count)

    sampler = TPESampler(seed=args.seed, multivariate=True)
    study = optuna.create_study(
        study_name=args.run_id,
        storage=f"sqlite:///{storage_path}",
        sampler=sampler,
        direction="minimize",
        load_if_exists=True,
    )
    is_new_study = len(study.trials) == 0
    if is_new_study and args.seed_defaults:
        study.enqueue_trial({name: val for name, val in zip(PARAM_NAMES, ev.default_vector())})
        print("[BO] Novi study: prvi trial ce koristiti zadane tezine iz predloska.")

    completed = sum(1 for t in study.trials if t.state == optuna.trial.TrialState.COMPLETE)
    scope_desc = (f"pools={args.pools} tasksources={args.tasksources} tasks={args.tasks}"
                  if (args.pools or args.tasksources or args.tasks) else "cijeli skup")
    print(f"[BO] run_id={args.run_id} | doseg: {scope_desc} | zavrseno {completed}/{args.target_trials} trialova "
          f"(baza: {storage_path})")

    if completed >= args.target_trials:
        print(f"[BO] Cilj vec dosegnut ({completed}/{args.target_trials} trialova). "
              f"Za novi pocetak obrisite {storage_path} ili koristite drugi --run-id.")
        try:
            finalize(ev, study, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[BO] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i study u SQLite bazi je netaknut - dovoljno je ponovno "
                  f"pokrenuti ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
        return

    todo = min(args.trials_per_run, args.target_trials - completed)
    print(f"[BO] radim jos {todo} trialova u ovom pokretanju")

    fail_tracker = {"consecutive_fails": 0, "total": 0, "failed": 0}

    def objective(trial: optuna.Trial) -> float:
        vector = [trial.suggest_int(name, lo, hi) for name, (lo, hi) in zip(PARAM_NAMES, ev.bounds)]
        res = ev.evaluate(vector, "train", pools=args.pools, tasksources=args.tasksources, tasks=args.tasks)
        trial.set_user_attr("n_used", res.n_used)
        trial.set_user_attr("n_total", res.n_total)
        trial.set_user_attr("attempts", res.attempts)
        fail_tracker["total"] += 1
        if not res.ok:
            fail_tracker["failed"] += 1
            fail_tracker["consecutive_fails"] += 1
            if fail_tracker["consecutive_fails"] == 3:
                print("  [BO] UPOZORENJE: 3 uzastopna triala su propala. Ako se ovo nastavi, "
                      "PREKINITE i provjerite runner/RabbitMQ/servise prije nego trosite preostali budzet.")
            raise optuna.TrialPruned()  # trial se ne racuna kao neuspjeh nego se izostavlja iz statistike
        fail_tracker["consecutive_fails"] = 0
        return res.objective  # MSE_train (minimizira se)

    def on_trial_end(study, trial):
        status = "OK" if trial.state == optuna.trial.TrialState.COMPLETE else str(trial.state)
        print(f"  [BO] trial {trial.number}: MSE={trial.value} ({status})")

    t0 = time.time()
    study.optimize(objective, n_trials=todo, callbacks=[on_trial_end])
    print(f"[BO] {todo} trialova gotovo za {time.time() - t0:.0f}s "
          f"({fail_tracker['failed']}/{fail_tracker['total']} propalo u ovom pokretanju).")

    completed = sum(1 for t in study.trials if t.state == optuna.trial.TrialState.COMPLETE)
    if completed >= args.target_trials:
        try:
            finalize(ev, study, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[BO] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i study u SQLite bazi je netaknut - dovoljno je ponovno "
                  f"pokrenuti ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
    else:
        print(f"[BO] Pokrenite ponovno ISTU naredbu za nastavak ({completed}/{args.target_trials} trialova gotovo).")


def plot_history(study, out_path, run_id):
    """Sprema SVG graf konvergencije: sivo = MSE_train pojedinog triala (sumovito, BO istrazuje),
    plavo = najbolji MSE do sad (running best) - ta linija je usporediva s GA/PSO konvergencijskim
    grafovima. Brzo je (<1s, jednom na kraju runa) - koristi samo vec zavrsene trialove iz studyja,
    ne racuna se nista novo."""
    completed = sorted(
        (t for t in study.trials if t.state == optuna.trial.TrialState.COMPLETE),
        key=lambda t: t.number,
    )
    if not completed:
        print("[BO] Nema zavrsenih trialova za graf - graf preskocen.")
        return
    try:
        import matplotlib
        matplotlib.use("Agg")  # bez GUI-ja, radi i bez pravog ekrana
        import matplotlib.pyplot as plt
    except ImportError:
        print("[BO] matplotlib nije instaliran - graf preskocen (pokreni: py -m pip install matplotlib).")
        return

    trial_nums = [t.number for t in completed]
    mse = [t.value for t in completed]
    running_best = []
    best_so_far = float("inf")
    for v in mse:
        best_so_far = min(best_so_far, v)
        running_best.append(best_so_far)

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.scatter(trial_nums, mse, color="#9ca3af", s=20, label="Train MSE (per trial)")
    ax.plot(trial_nums, running_best, color="#2563eb", linewidth=2, label="Best so far")
    ax.set_xlabel("Trial")
    ax.set_ylabel("Best train MSE")
    ax.set_title(run_id)
    ax.grid(True, alpha=0.3)
    ax.legend()
    fig.tight_layout()
    fig.savefig(out_path, format="svg")
    plt.close(fig)


def finalize(ev, study, out_dir, args):
    print(f"\n[BO] Cilj dosegnut. Zavrsna evaluacija na train+test...")
    best_vector = [study.best_params[name] for name in PARAM_NAMES]
    res = ev.evaluate_final(best_vector, str(out_dir / "final"), f"{args.run_id}_best",
                             pools=args.pools, tasksources=args.tasksources, tasks=args.tasks)
    named = ev.vector_to_named(best_vector)
    print(f"[BO] Train MSE={describe_mse(res['train'])}  Test MSE={describe_mse(res['test'])}")
    config_path = out_dir / f"{args.run_id}_best_config.json"
    ev.save_grading_config(best_vector, str(config_path))
    print(f"[BO] Konfiguracija za stvarno ocjenjivanje spremljena u {config_path}")
    summary_path = out_dir / f"{args.run_id}_summary.txt"
    completed = sum(1 for t in study.trials if t.state == optuna.trial.TrialState.COMPLETE)
    with open(summary_path, "w", encoding="utf-8") as f:
        f.write(f"BO run_id={args.run_id} seed={args.seed} trials={completed}\n")
        f.write(f"Train MSE: {describe_mse(res['train'])}\nTest MSE: {describe_mse(res['test'])}\n\n")
        f.write("Najbolji parametri:\n")
        for k, v in named.items():
            f.write(f"  {k} = {v}\n")
        f.write("\nPovijest (trial, MSE_train):\n")
        for t in sorted(study.trials, key=lambda t: t.number):
            if t.state == optuna.trial.TrialState.COMPLETE:
                f.write(f"  ({t.number}, {t.value})\n")
    print(f"[BO] Sazetak spremljen u {summary_path}")

    plot_path = out_dir / f"{args.run_id}_fitness.svg"
    plot_history(study, plot_path, args.run_id)
    print(f"[BO] Graf konvergencije spremljen u {plot_path}")


if __name__ == "__main__":
    main()
