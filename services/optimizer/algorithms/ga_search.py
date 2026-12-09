#!/usr/bin/env python3
"""
ga_search.py - Genetski algoritam (PyGAD) za 26 parametara tezina ocjenjivaca.

Fitness je 1/MSE_train (izvorni princip iz ga_static.py): GA NE vidi validaciju/test tijekom
pretrage, isto kao PSO i BO u ovoj reviziji. Test se racuna jednom na kraju, na najboljoj jedinki.

Checkpointing: koristi PyGAD-ov ugradjeni pygad.save()/pygad.load() (pickle cijele GA instance -
populacija, generatori slucajnih brojeva, povijest fitnessa, sve se vraca tocno kako je bilo).
fitness_func i on_generation NISU dio onoga sto se pouzdano prenosi preko procesa (funkcije se
pickle-aju po imenu modula), pa se nakon load-a UVIJEK ponovno pridruzuju eksplicitno prije run()-a.
To je upravo bio uzrok bug-a u originalnoj skripti: globalne varijable (best_fitness, best_val_mse,
start_time) drzale su se ODVOJENO od ga_instance-a i gubile se pri svakom ponovnom pokretanju
procesa. Ovdje nema vanjskih globalnih varijabli koje prezivljavaju izmedju pokretanja - sve sto
mora prezivjeti (povijest po generacijama, najbolje rjesenje) drzi se KAO ATRIBUT ga_instance-a i
stoga se automatski sprema/vraca zajedno s njom.

Evaluacija: sekvencijalna (jedna jedinka u isto vrijeme), isto kao PSO i BO - BEZ PyGAD-ovog
parallel_processing (originalna skripta je koristila parallel_processing=12, ali to je
arhitektonski nekonzistentno s PSO/BO konvencijom max_concurrent=1, a i ranije je utvrdjeno da
usporedno pokretanje ne pomaze jer je grlo bocve nizvodno, u mikroservisima, ne u Python procesu).

Zadano: 1 generacija po pokretanju (cilja ~8h), cilj 8 generacija ukupno, populacija 20
(sol_per_pop=20) -> stvarno ~147 evaluacija ukupno (mjereno), isti red velicine kao PSO (160) i
BO (144).

Upotreba (ponoviti istu naredbu dok se ne ispise "Cilj dosegnut"):
    py ga_search.py --run-id ga_seed42

Prilagodba budzeta:
    py ga_search.py --run-id ga_seed42 --population 20 --target-generations 8 --generations-per-run 1
"""
import argparse
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluation import Evaluator, FatalEvaluationError, PARAM_NAMES, N_PARAMS, seed_everything, describe_mse  # noqa: E402

import pygad  # noqa: E402

# GA hiperparametri (preuzeti iz izvorne ga_static.py, nisu posebno ponovno ugadjani)
NUM_PARENTS_MATING = 6
MUTATION_START, MUTATION_END = 12, 8   # linearno opada kroz target_generations (isto nacelo kao PSO-ova inercija)


def make_fitness_func(ev, pools, tasksources, tasks, gen_counter):
    """Zatvorenje koje evaluator i doseg (pools/tasksources/tasks) pridruzuje PyGAD-ovom pozivu.
    gen_counter je mutable dict koji broji uspjeh/neuspjeh evaluacija U TRENUTNOJ generaciji
    (samo za upozorenja na ispisu - ne treba prezivjeti izmedju pokretanja)."""

    def fitness_func(ga_instance, solution, solution_idx):
        res = ev.evaluate(solution, "train", pools=pools, tasksources=tasksources, tasks=tasks)
        gen_counter["total"] += 1
        if res.ok:
            gen_counter["ok"] += 1
        else:
            gen_counter["fail"] += 1
        print(f"  [GA] gen {ga_instance.generations_completed} jedinka {solution_idx + 1}/"
              f"{ga_instance.sol_per_pop}: MSE={res.mse} ({'OK' if res.ok else 'NIJE OK'}, "
              f"pokusaja={res.attempts}, {res.seconds:.1f}s)")
        return res.fitness

    return fitness_func


def make_on_generation(target_generations):
    def on_generation(ga_instance):
        best_idx = int(ga_instance.last_generation_fitness.argmax())
        best_fit = float(ga_instance.last_generation_fitness[best_idx])
        best_sol = ga_instance.population[best_idx].tolist()
        gen = ga_instance.generations_completed
        if not hasattr(ga_instance, "gen_history"):
            ga_instance.gen_history = []  # [(gen, best_fitness, best_mse_approx)]
        best_mse = (1.0 / best_fit) if best_fit > 0 else None
        ga_instance.gen_history.append((gen, best_fit, best_mse))
        print(f"[GA] Generacija {gen}/{target_generations} zavrsena. "
              f"Najbolji fitness u generaciji = {best_fit:.6g} (MSE≈{best_mse})")

        # dinamicka mutacija - linearni pad MUTATION_START -> MUTATION_END kroz target_generations
        rate = MUTATION_START - (MUTATION_START - MUTATION_END) * min(gen / max(target_generations, 1), 1.0)
        ga_instance.mutation_percent_genes = max(MUTATION_END, rate)

    return on_generation


def load_or_init_ga(checkpoint_path, population, bounds, seed, target_generations, generations_this_run):
    gene_space = [{"low": lo, "high": hi, "step": 1} for lo, hi in bounds]
    if checkpoint_path.exists():
        ga_instance = pygad.load(str(checkpoint_path.with_suffix("")))
        print(f"[GA] Ucitan checkpoint: {checkpoint_path} "
              f"(zavrsenih generacija: {ga_instance.generations_completed})")
        return ga_instance
    print(f"[GA] Nema checkpointa, nova populacija: {population} jedinki, seed={seed}")
    ga_instance = pygad.GA(
        num_generations=generations_this_run,
        num_parents_mating=NUM_PARENTS_MATING,
        fitness_func=lambda ga, sol, idx: 0.0,  # placeholder - pravi se pridruzuje odmah nakon konstrukcije
        sol_per_pop=population,
        num_genes=N_PARAMS,
        gene_space=gene_space,
        gene_type=int,
        mutation_percent_genes=MUTATION_START,
        keep_elitism=1,
        crossover_type="uniform",
        mutation_type="random",
        mutation_by_replacement=True,
        parent_selection_type="tournament",
        random_seed=seed,
        save_best_solutions=False,   # cuvamo samo svoju kompaktnu gen_history (memorijski jeftinije)
        save_solutions=False,
    )
    return ga_instance


def save_checkpoint(ga_instance, checkpoint_path):
    """Sprema GA instancu. fitness_func/on_generation su zatvorenja koja drze Evaluator (a taj
    drzi threading.Lock/Semaphore) - to se NE moze pickle-ati, pa se privremeno odvoje prije
    spremanja i odmah vrate natrag (poziva se jedino iz ovog procesa, nikad usporedno)."""
    saved_fitness_func, saved_on_generation = ga_instance.fitness_func, ga_instance.on_generation
    ga_instance.fitness_func = None
    ga_instance.on_generation = None
    try:
        # pygad.save dodaje '.pkl' sam; cuvamo bez ekstenzije i koristimo tmp+rename za atomicnost
        tmp_stem = checkpoint_path.with_suffix(".tmp")
        ga_instance.save(str(tmp_stem))
        tmp_stem.with_suffix(".tmp.pkl").replace(checkpoint_path)
    finally:
        ga_instance.fitness_func = saved_fitness_func
        ga_instance.on_generation = saved_on_generation


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--template", default=str(HERE.parent / "configs" / "config.template.static.json"))
    ap.add_argument("--runner", default=str(HERE.parent.parent / "calibration-runner"))
    ap.add_argument("--split", default=str(HERE.parent / "split" / "split_combined_all" / "split_tasks.csv"))
    ap.add_argument("--run-id", required=True, help="jedinstveni identifikator ovog pokretanja (npr. ga_seed42)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--population", type=int, default=20)
    ap.add_argument("--target-generations", type=int, default=8)
    ap.add_argument("--generations-per-run", type=int, default=1, help="koliko generacija odraditi u OVOM pokretanju prije izlaska")
    ap.add_argument("--task-timeout-ms", type=int, default=300000)
    ap.add_argument("--worker-count", type=int, default=None,
                     help="broj paralelnih workera u runneru za OCJENJIVANJE RJESENJA unutar jedne evaluacije "
                          "(WORKER_COUNT u config.json). Zadano: None = runner sam odlucuje (trenutno 8). "
                          "Ovo NIJE isto sto i paralelizacija GA jedinki (ta je namjerno iskljucena) - ovo je "
                          "konkurentnost nizvodno, u mikroservisima koji ocjenjuju SQL rjesenja. Testiraj na "
                          "jednom manjem poolu prije nego primijenis na cijeli FER skup (9000 rjesenja) - "
                          "stvarna korist ovisi o tome je li grlo boce u bazi/queue-u elasticno na vise workera.")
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
    # Sufiks razlicit od PSO-ovog '*_checkpoint.pkl' da check_status.py moze razlikovati vrste.
    checkpoint_path = out_dir / f"{args.run_id}_ga_checkpoint.pkl"
    log_dir = out_dir / "evaluations"

    seed_everything(args.seed)
    ev = Evaluator(args.template, args.runner, args.split, algorithm="ga", seed=args.seed,
                   run_id=args.run_id, log_dir=str(log_dir), task_timeout_ms=args.task_timeout_ms,
                   worker_count=args.worker_count)
    bounds = [(int(lo), int(hi)) for lo, hi in ev.bounds]

    ga_instance = load_or_init_ga(checkpoint_path, args.population, bounds, args.seed,
                                   args.target_generations, args.generations_per_run)
    if ga_instance.sol_per_pop != args.population:
        sys.exit(f"Checkpoint ima populaciju {ga_instance.sol_per_pop}, a zatrazeno je {args.population}. "
                  f"Ili promijenite --population natrag, ili obrisite {checkpoint_path} za novi pocetak.")

    completed = ga_instance.generations_completed
    gen_counter = {"total": 0, "ok": 0, "fail": 0}
    ga_instance.fitness_func = make_fitness_func(ev, args.pools, args.tasksources, args.tasks, gen_counter)
    ga_instance.on_generation = make_on_generation(args.target_generations)

    if completed >= args.target_generations:
        print(f"[GA] Cilj vec dosegnut ({completed}/{args.target_generations} generacija). "
              f"Obrisite {checkpoint_path} za novi pocetak s ovim run-id-em.")
        try:
            finalize(ev, ga_instance, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[GA] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i checkpoint je netaknut - dovoljno je ponovno pokrenuti "
                  f"ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
        return

    todo = min(args.generations_per_run, args.target_generations - completed)
    scope_desc = (f"pools={args.pools} tasksources={args.tasksources} tasks={args.tasks}"
                  if (args.pools or args.tasksources or args.tasks) else "cijeli skup")
    print(f"[GA] run_id={args.run_id} | doseg: {scope_desc} | zavrseno {completed}/{args.target_generations} generacija | "
          f"radim jos {todo} u ovom pokretanju")

    ga_instance.num_generations = todo  # tocno onoliko koliko run() izvrsi u ovom pokretanju
    t0 = time.time()
    try:
        ga_instance.run()
    except Exception as e:
        # cuvamo checkpoint i prije propagiranja greske ako je bilo i djelomicnog napretka
        if ga_instance.generations_completed > completed:
            save_checkpoint(ga_instance, checkpoint_path)
        raise
    save_checkpoint(ga_instance, checkpoint_path)
    print(f"[GA] {todo} generacija gotovo za {time.time() - t0:.0f}s "
          f"({gen_counter['fail']}/{gen_counter['total']} evaluacija NIJE uspjelo u ovom pokretanju).")

    if gen_counter["total"] > 0 and gen_counter["ok"] == 0:
        print(f"  [GA] UPOZORENJE: SVE evaluacije u ovom pokretanju su propale. Ako se ovo ponovi, "
              f"PREKINITE i provjerite runner/RabbitMQ/servise prije nego trosite preostali budzet.")
    elif gen_counter["fail"] > 0:
        print(f"  [GA] UPOZORENJE: {gen_counter['fail']}/{gen_counter['total']} evaluacija u ovom pokretanju "
              f"NIJE uspjelo (vidi output/evaluations log ili log.txt runnera za uzrok).")

    completed = ga_instance.generations_completed
    if completed >= args.target_generations:
        try:
            finalize(ev, ga_instance, out_dir, args)
        except FatalEvaluationError as e:
            print(f"\n[GA] Zavrsna evaluacija nije uspjela: {e}\n"
                  f"Pretraga je vec zavrsena i checkpoint je netaknut - dovoljno je ponovno pokrenuti "
                  f"ISTU naredbu da se samo ponovi zavrsna evaluacija.")
            sys.exit(1)
    else:
        print(f"[GA] Pokrenite ponovno ISTU naredbu za nastavak "
              f"({completed}/{args.target_generations} generacija gotovo).")


def plot_history(history, out_path, run_id):
    """Sprema SVG graf konvergencije (najbolji train MSE kroz generacije). Brzo je (<1s, jednom
    na kraju runa) jer se crta samo kompaktna gen_history, ne ponovno racuna nista."""
    if not history:
        print("[GA] Nema povijesti generacija za graf (prazan gen_history) - graf preskocen.")
        return
    try:
        import matplotlib
        matplotlib.use("Agg")  # bez GUI-ja, radi i bez pravog ekrana
        import matplotlib.pyplot as plt
    except ImportError:
        print("[GA] matplotlib nije instaliran - graf preskocen (pokreni: py -m pip install matplotlib).")
        return

    gens = [row[0] for row in history]
    best_mse = [row[2] for row in history]

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.plot(gens, best_mse, marker="o", color="#2563eb", linewidth=2)
    ax.set_xlabel("Generation")
    ax.set_ylabel("Best train MSE")
    ax.set_title(run_id)
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_path, format="svg")
    plt.close(fig)


def finalize(ev, ga_instance, out_dir, args):
    print(f"\n[GA] Cilj dosegnut ({ga_instance.generations_completed} generacija). Zavrsna evaluacija na train+test...")
    best_sol, best_fit, _ = ga_instance.best_solution()
    best_vector = best_sol.tolist() if hasattr(best_sol, "tolist") else list(best_sol)
    res = ev.evaluate_final(best_vector, str(out_dir / "final"), f"{args.run_id}_best",
                             pools=args.pools, tasksources=args.tasksources, tasks=args.tasks)
    named = ev.vector_to_named(best_vector)
    print(f"[GA] Train MSE={describe_mse(res['train'])}  Test MSE={describe_mse(res['test'])}")
    config_path = out_dir / f"{args.run_id}_best_config.json"
    ev.save_grading_config(best_vector, str(config_path))
    print(f"[GA] Konfiguracija za stvarno ocjenjivanje spremljena u {config_path}")
    summary_path = out_dir / f"{args.run_id}_summary.txt"
    history = getattr(ga_instance, "gen_history", [])
    with open(summary_path, "w", encoding="utf-8") as f:
        f.write(f"GA run_id={args.run_id} seed={args.seed} population={ga_instance.sol_per_pop} "
                f"generations={ga_instance.generations_completed}\n")
        f.write(f"Train MSE: {describe_mse(res['train'])}\nTest MSE: {describe_mse(res['test'])}\n\n")
        f.write("Najbolji parametri:\n")
        for k, v in named.items():
            f.write(f"  {k} = {v}\n")
        f.write("\nPovijest (generacija, best_fitness, best_train_mse_approx):\n")
        for row in history:
            f.write(f"  {row}\n")
    print(f"[GA] Sazetak spremljen u {summary_path}")

    plot_path = out_dir / f"{args.run_id}_fitness.svg"
    plot_history(history, plot_path, args.run_id)
    print(f"[GA] Graf konvergencije spremljen u {plot_path}")


if __name__ == "__main__":
    main()
