#!/usr/bin/env python3
"""
pso_search.py - Particle Swarm Optimization za 26 parametara tezina ocjenjivaca.

Fitness je 1/MSE_train (isti princip kao ga_static.py): PSO NE vidi validaciju/test tijekom
pretrage, po uzoru na GA. Test se racuna jednom na kraju, nakon zadnje iteracije.

Checkpointing: stanje roja (pozicije, brzine, best-ovi, stanje generatora slucajnih brojeva)
sprema se u --checkpoint nakon SVAKE iteracije. Ponovno pokretanje ISTOM naredbom automatski
nastavlja od zadnjeg spremljenog stanja - bezopasno je prekinuti proces u bilo kojem trenutku
IZMEDU dvije iteracije (unutar jedne iteracije evaluation.py-ev vlastiti keš stiti vec izracunate
evaluacije ako se skripta ugasi usred iteracije i ponovo pokrene).

Zadano: 1 iteracija po pokretanju (cilja ~8h), cilj 8 iteracija ukupno (uskladeno s GA/BO budzetom).

Upotreba (ponoviti istu naredbu dok se ne ispise "Cilj dosegnut"):
    py pso_search.py --run-id pso_seed42

Prilagodba budzeta:
    py pso_search.py --run-id pso_seed42 --particles 20 --target-iterations 8 --iterations-per-run 1
"""
import argparse
import copy
import pickle
import random
import sys
import time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluation import Evaluator, FatalEvaluationError, PARAM_NAMES, N_PARAMS, seed_everything, describe_mse  # noqa: E402

# PSO hiperparametri (standardne vrijednosti; nisu posebno ugadani)
W_MAX, W_MIN = 0.9, 0.4   # inercija linearno opada od w_max prema w_min kroz target_iterations
C1, C2 = 1.6, 1.6         # kognitivna / socijalna komponenta
V_MAX_FRACTION = 0.2      # najveca brzina po dimenziji = frakcija raspona [lo, hi]


class Swarm:
    """Cuva cijelo stanje roja; sve numericke vrijednosti su obicne Python liste (radi jednostavnog pickle-a)."""

    def __init__(self, n_particles, bounds, rng):
        self.iteration = 0
        self.bounds = bounds
        self.positions = [[rng.uniform(lo, hi) for lo, hi in bounds] for _ in range(n_particles)]
        v_max = [(hi - lo) * V_MAX_FRACTION for lo, hi in bounds]
        self.v_max = v_max
        self.velocities = [[rng.uniform(-vm, vm) for vm in v_max] for _ in range(n_particles)]
        self.personal_best_pos = [list(p) for p in self.positions]
        self.personal_best_fit = [0.0] * n_particles       # fitness = 1/MSE, veci je bolji
        self.personal_best_mse = [None] * n_particles
        self.global_best_pos = list(self.positions[0])
        self.global_best_fit = 0.0
        self.global_best_mse = None
        self.rng_state = rng.getstate()
        self.history = []  # [(iteration, global_best_fit, global_best_mse)]


def load_or_init_swarm(checkpoint_path, n_particles, bounds, seed):
    if checkpoint_path.exists():
        with open(checkpoint_path, "rb") as f:
            swarm = pickle.load(f)
        print(f"[PSO] Ucitan checkpoint: {checkpoint_path} (zavrsenih iteracija: {swarm.iteration})")
        rng = random.Random()
        rng.setstate(swarm.rng_state)
        return swarm, rng
    rng = random.Random(seed)
    swarm = Swarm(n_particles, bounds, rng)
    print(f"[PSO] Nema checkpointa, novi roj: {n_particles} cestica, seed={seed}")
    return swarm, rng


def save_checkpoint(swarm, rng, checkpoint_path):
    swarm.rng_state = rng.getstate()
    tmp = checkpoint_path.with_suffix(".tmp")
    with open(tmp, "wb") as f:
        pickle.dump(swarm, f)
    tmp.replace(checkpoint_path)  # atomicno na vecini sustava - izbjegava pola-zapisan checkpoint pri padu


def run_iteration(swarm, rng, bounds, ev, target_iterations, pools=None, tasksources=None, tasks=None):
    """Jedna PSO iteracija: evaluira sve cestice na treningu, azurira best-ove, pomice roj."""
    n = len(swarm.positions)
    w = W_MAX - (W_MAX - W_MIN) * min(swarm.iteration / max(target_iterations - 1, 1), 1.0)

    n_ok = 0
    for i in range(n):
        res = ev.evaluate(swarm.positions[i], "train", pools=pools, tasksources=tasksources, tasks=tasks)
        if res.ok:
            n_ok += 1
        fit = res.fitness
        if fit > swarm.personal_best_fit[i]:
            swarm.personal_best_fit[i] = fit
            swarm.personal_best_pos[i] = list(swarm.positions[i])
            swarm.personal_best_mse[i] = res.mse
        if fit > swarm.global_best_fit:
            swarm.global_best_fit = fit
            swarm.global_best_pos = list(swarm.positions[i])
            swarm.global_best_mse = res.mse
        status = "OK" if res.ok else "NIJE OK"
        print(f"  [PSO] iter {swarm.iteration + 1} cestica {i + 1}/{n}: MSE={res.mse} ({status}, "
              f"pokusaja={res.attempts}, {res.seconds:.1f}s)")

    if n_ok < n:
        print(f"  [PSO] UPOZORENJE: {n - n_ok}/{n} evaluacija u ovoj iteraciji NIJE uspjelo "
              f"(vidi output/evaluations log ili log.txt runnera za uzrok). Iteracija se ipak racuna kao odradjena.")
    if n_ok == 0:
        print(f"  [PSO] UPOZORENJE: SVE evaluacije u ovoj iteraciji su propale - roj se nije pomaknuo "
              f"na temelju stvarnih ocjena. Ako se ovo ponovi u sljedecoj iteraciji, PREKINITE i provjerite "
              f"runner/RabbitMQ/servise prije nego trosite preostali budzet.")
    swarm.history.append((swarm.iteration + 1, swarm.global_best_fit, swarm.global_best_mse, n_ok, n))

    for i in range(n):
        for d, (lo, hi) in enumerate(bounds):
            r1, r2 = rng.random(), rng.random()
            cognitive = C1 * r1 * (swarm.personal_best_pos[i][d] - swarm.positions[i][d])
            social = C2 * r2 * (swarm.global_best_pos[d] - swarm.positions[i][d])
            v = w * swarm.velocities[i][d] + cognitive + social
            v = max(-swarm.v_max[d], min(swarm.v_max[d], v))
            swarm.velocities[i][d] = v
            new_pos = swarm.positions[i][d] + v
            swarm.positions[i][d] = max(lo, min(hi, new_pos))  # odbijanje o granicu (clip)

    swarm.iteration += 1


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--template", default=str(HERE.parent / "configs" / "config.template.static.json"))
    ap.add_argument("--runner", default=str(HERE.parent.parent / "calibration-runner"))
    ap.add_argument("--split", default=str(HERE.parent / "split" / "split_combined_all" / "split_tasks.csv"))
    ap.add_argument("--run-id", required=True, help="jedinstveni identifikator ovog pokretanja (npr. pso_seed42)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--particles", type=int, default=20)
    ap.add_argument("--target-iterations", type=int, default=8)
    ap.add_argument("--iterations-per-run", type=int, default=1, help="koliko iteracija odraditi u OVOM pokretanju prije izlaska")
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
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_path = out_dir / f"{args.run_id}_checkpoint.pkl"
    log_dir = out_dir / "evaluations"

    seed_everything(args.seed)
    ev = Evaluator(args.template, args.runner, args.split, algorithm="pso", seed=args.seed,
                   run_id=args.run_id, log_dir=str(log_dir), task_timeout_ms=args.task_timeout_ms,
                   worker_count=args.worker_count)
    bounds = [(float(lo), float(hi)) for lo, hi in ev.bounds]

    swarm, rng = load_or_init_swarm(checkpoint_path, args.particles, bounds, args.seed)
    if len(swarm.positions) != args.particles:
        sys.exit(f"Checkpoint ima {len(swarm.positions)} cestica, a zatrazeno je {args.particles}. "
                  f"Ili promijenite --particles natrag, ili obrisite {checkpoint_path} za novi pocetak.")

    if swarm.iteration >= args.target_iterations:
        print(f"[PSO] Cilj vec dosegnut ({swarm.iteration}/{args.target_iterations} iteracija). "
              f"Obrisite {checkpoint_path} za novi pocetak s ovim run-id-em.")
        try:
            finalize(ev, swarm, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[PSO] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i checkpoint je netaknut - dovoljno je ponovno pokrenuti "
                  f"ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
        return

    todo = min(args.iterations_per_run, args.target_iterations - swarm.iteration)
    scope_desc = (f"pools={args.pools} tasksources={args.tasksources} tasks={args.tasks}"
                  if (args.pools or args.tasksources or args.tasks) else "cijeli skup")
    print(f"[PSO] run_id={args.run_id} | doseg: {scope_desc} | zavrseno {swarm.iteration}/{args.target_iterations} iteracija | "
          f"radim jos {todo} u ovom pokretanju")

    for _ in range(todo):
        t0 = time.time()
        run_iteration(swarm, rng, bounds, ev, args.target_iterations, pools=args.pools, tasksources=args.tasksources,
                      tasks=args.tasks)
        save_checkpoint(swarm, rng, checkpoint_path)
        print(f"[PSO] Iteracija {swarm.iteration}/{args.target_iterations} gotova za {time.time() - t0:.0f}s. "
              f"Globalno najbolji MSE_train = {swarm.global_best_mse}")

    if swarm.iteration >= args.target_iterations:
        try:
            finalize(ev, swarm, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[PSO] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i checkpoint je netaknut - dovoljno je ponovno pokrenuti "
                  f"ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
    else:
        print(f"[PSO] Pokrenite ponovno ISTU naredbu za nastavak "
              f"({swarm.iteration}/{args.target_iterations} iteracija gotovo).")


def plot_history(history, out_path, run_id):
    """Sprema SVG graf konvergencije (globalno najbolji train MSE kroz iteracije). Brzo je
    (<1s, jednom na kraju runa) - crta se samo kompaktna swarm.history, ne racuna se nista novo."""
    if not history:
        print("[PSO] Nema povijesti iteracija za graf (prazna history) - graf preskocen.")
        return
    try:
        import matplotlib
        matplotlib.use("Agg")  # bez GUI-ja, radi i bez pravog ekrana
        import matplotlib.pyplot as plt
    except ImportError:
        print("[PSO] matplotlib nije instaliran - graf preskocen (pokreni: py -m pip install matplotlib).")
        return

    iters = [row[0] for row in history]
    best_mse = [row[2] for row in history]

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.plot(iters, best_mse, marker="o", color="#2563eb", linewidth=2)
    ax.set_xlabel("Iteration")
    ax.set_ylabel("Best train MSE")
    ax.set_title(run_id)
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_path, format="svg")
    plt.close(fig)


def finalize(ev, swarm, out_dir, args):
    print(f"\n[PSO] Cilj dosegnut ({swarm.iteration} iteracija). Zavrsna evaluacija na train+test...")
    res = ev.evaluate_final(swarm.global_best_pos, str(out_dir / "final"), f"{args.run_id}_best",
                             pools=args.pools, tasksources=args.tasksources, tasks=args.tasks)
    named = ev.vector_to_named(swarm.global_best_pos)
    print(f"[PSO] Train MSE={describe_mse(res['train'])}  Test MSE={describe_mse(res['test'])}")
    config_path = out_dir / f"{args.run_id}_best_config.json"
    ev.save_grading_config(swarm.global_best_pos, str(config_path))
    print(f"[PSO] Konfiguracija za stvarno ocjenjivanje spremljena u {config_path}")
    summary_path = out_dir / f"{args.run_id}_summary.txt"
    with open(summary_path, "w", encoding="utf-8") as f:
        f.write(f"PSO run_id={args.run_id} seed={args.seed} particles={len(swarm.positions)} "
                f"iterations={swarm.iteration}\n")
        f.write(f"Train MSE: {describe_mse(res['train'])}\nTest MSE: {describe_mse(res['test'])}\n\n")
        f.write("Najbolji parametri:\n")
        for k, v in named.items():
            f.write(f"  {k} = {v}\n")
        f.write("\nPovijest (iteracija, best_fitness, best_train_mse, uspjesnih/ukupno cestica):\n")
        for row in swarm.history:
            f.write(f"  {row}\n")
    print(f"[PSO] Sazetak spremljen u {summary_path}")

    plot_path = out_dir / f"{args.run_id}_fitness.svg"
    plot_history(swarm.history, plot_path, args.run_id)
    print(f"[PSO] Graf konvergencije spremljen u {plot_path}")


if __name__ == "__main__":
    main()
