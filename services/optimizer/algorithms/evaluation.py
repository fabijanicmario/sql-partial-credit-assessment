"""
evaluation.py - zajednički modul za evaluaciju konfiguracija težina (GA, PSO, BO).

Sva tri algoritma dobivaju ISTI prostor pretrage, ISTU funkciju cilja (MSE na treningu),
isto rukovanje greškama i isto bilježenje. Razlikuju se samo u strategiji pretrage.

Osnovna upotreba:

    from evaluation import Evaluator, PARAM_NAMES, seed_everything

    seed_everything(42)
    ev = Evaluator(
        template_path="../configs/config.template.static.json",
        runner_dir="../../calibration-runner",
        split_file="../split/split_combined_all/split_tasks.csv",
        algorithm="ga", seed=42,
    )

    # GA (PyGAD):    fitness_func = lambda ga, sol, idx: ev.evaluate(sol).fitness   # maksimizira 1/MSE
    # PSO:           fitness = ev.evaluate(position).fitness
    # BO (Optuna):   return ev.evaluate([trial.suggest_int(n, lo, hi)
    #                                    for n, (lo, hi) in zip(PARAM_NAMES, ev.bounds)]).objective   # minimizira MSE

    # Nakon optimizacije (jednom, na testnom skupu):
    ev.evaluate_final(best_vector, out_dir="output/final", label="ga_seed42")

Pravila:
  * tijekom pretrage se koristi samo skup 'train' (test se ne dotiče);
  * evaluacija je 'ok' samo ako je runner ocijenio sva rjesenja (n_used == n_total; iznimka: max_bad_fraction);
  * neuspjela/nepotpuna evaluacija se automatski ponavlja (max_retries), a ako i dalje nije ok,
    objective je +inf, a fitness 0 (nikad lazni "najgori mogući MSE");
  * svaka evaluacija se dopisuje u JSONL log (parametri, MSE, brojaci, vrijeme) za krivulje "najbolje vs. broj evaluacija".
"""
from __future__ import annotations

import copy
import csv
import hashlib
import json
import os
import random
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

# ----------------------------------------------------------------------------------------------
# Prostor pretrage: 26 cjelobrojnih parametara (6 tezina klauzula + 20 'deduct' vrijednosti)
# Redoslijed i granice identicni onima u ga_static.py (referentni algoritam).
# ----------------------------------------------------------------------------------------------
SQL_CLAUSE_KEYS: List[str] = [
    "clause_points_from", "clause_points_where", "clause_points_groupby",
    "clause_points_having", "clause_points_select", "clause_points_orderby",
]

STATIC_METHOD_KEYS: List[str] = [
    "from_each_missing_table", "from_each_wrong_join", "from_on_wrong_part",
    "where_wrong_rows", "where_partial_correct_column", "where_same_value", "where_wrong_operator",
    "having_wrong_rows", "having_partial_correct_column", "having_same_value",
    "having_missing_function_column", "having_missing_aggregate_column",
    "groupby_not_correct", "groupby_partial_correct_column",
    "select_missing_regular_column", "select_missing_function_column", "select_missing_aggregate_column",
    "orderby_each_missing_column", "orderby_each_wrong_ascdesc", "orderby_each_wrong_column_order",
]

# Parametri koji moraju biti negativni (u predlosku imaju negativan zadani 'deduct')
NEGATIVE_DEDUCT_KEYS = {
    "where_partial_correct_column", "where_same_value",
    "having_partial_correct_column", "having_same_value",
    "groupby_partial_correct_column",
}

PARAM_NAMES: List[str] = SQL_CLAUSE_KEYS + STATIC_METHOD_KEYS
N_PARAMS = len(PARAM_NAMES)  # 26

# Kljucevi koji postoje u predlosku SAMO zbog pretrage/runnera, a ne pripadaju "pravoj"
# konfiguraciji kojom se stvarno ocjenjuju rjesenja (nemaju ih stvarni config.json fajlovi).
# Koristi se i izvan Evaluatora (npr. make_config_json.py) za konverziju vec gotovih summary.txt.
SEARCH_ONLY_KEYS: Tuple[str, ...] = (
    "SAMPLE_SIZE", "_SAMPLE_SIZE_INFO", "DATASET", "_DATASET_INFO",
    "SPLIT_FILE", "POOLS", "TASKSOURCES", "TASK_TIMEOUT_MS", "WORKER_COUNT", "PER_SOLUTION_OUT",
)


def default_bounds() -> List[Tuple[int, int]]:
    """Granice kao u GA/PSO: [0, 100] za pozitivne, [-100, -1] za negativne parametre."""
    return [(-100, -1) if name in NEGATIVE_DEDUCT_KEYS else (0, 100) for name in PARAM_NAMES]


# Poruke runnera koje su deterministicke (ponavljanje ne pomaze) -> odmah prekid
FATAL_PATTERNS = (
    "SPLIT_FILE", "Invalid DATASET", "does not match the split", "Empty dataset",
    "ENOENT", "Split file",
)


class FatalEvaluationError(RuntimeError):
    """Greska koju ponavljanje ne moze popraviti (konfiguracija, split, baza) ili konacna evaluacija koja nije uspjela."""


def describe_mse(res: "EvalResult") -> str:
    """Citljiv prikaz MSE za ispis/summary: broj ako postoji, inace 'N/A' s razlogom (npr. prazan
    test dataset za premali --tasks scope - vidi EvalResult.error)."""
    if res.mse is not None:
        return str(res.mse)
    return f"N/A ({res.error})" if res.error else "N/A"


def seed_everything(seed: int) -> None:
    """Postavlja seed za random i numpy (ako postoji). Za PyGAD koristite random_seed=seed, za Optunu TPESampler(seed=seed)."""
    random.seed(seed)
    os.environ["PYTHONHASHSEED"] = str(seed)
    try:
        import numpy as np
        np.random.seed(seed)
    except ImportError:
        pass


@dataclass
class EvalResult:
    mse: Optional[float]
    ok: bool                      # evaluacija je potpuna i prihvatljiva
    dataset: str
    n_total: int = 0
    n_used: int = 0
    n_error: int = 0
    n_default: int = 0
    n_tasks: int = 0
    attempts: int = 1
    seconds: float = 0.0
    error: Optional[str] = None
    stderr_tail: Optional[str] = None  # zadnjih nekoliko redaka stderr-a runnera (npr. stvarna RabbitMQ greska)
    split_sha256: Optional[str] = None
    eval_index: int = 0           # redni broj u ovom Evaluatoru (redoslijed zavrsetka)
    search_index: int = 0         # redni broj medu evaluacijama tijekom pretrage (tag='search'); 0 za ostale

    @property
    def objective(self) -> float:
        """Za minimizaciju (BO): MSE, ili +inf ako evaluacija nije ok."""
        return float(self.mse) if (self.ok and self.mse is not None) else float("inf")

    @property
    def fitness(self) -> float:
        """Za maksimizaciju (GA, PSO): 1/MSE, ili 0 ako evaluacija nije ok."""
        if not self.ok or self.mse is None:
            return 0.0
        return 1.0 / max(float(self.mse), 1e-12)


def _parse_runner_output(stdout: str) -> Optional[dict]:
    """Zadnji redak stdout-a koji je JSON objekt s kljucem 'MSE:' (otporno na dodatne ispise)."""
    for line in reversed(stdout.strip().splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict) and "MSE:" in obj:
                return obj
    return None


class Evaluator:
    def __init__(
        self,
        template_path: str,
        runner_dir: str,
        split_file: str,
        *,
        algorithm: str = "unknown",
        seed: Optional[int] = None,
        run_id: Optional[str] = None,
        log_dir: str = "output/evaluations",
        resume_from: Optional[Sequence[str]] = None,  # putanje do JSONL logova cijih se 'search' evaluacije koriste kao keš
        bounds: Optional[Sequence[Tuple[int, int]]] = None,
        max_retries: int = 2,
        retry_delay_s: float = 5.0,
        max_bad_fraction: float = 0.0,
        subprocess_timeout_s: Optional[float] = 10800,
        task_timeout_ms: int = 300000,
        worker_count: Optional[int] = None,  # None = runner odlucuje (zadano 8)
        max_concurrent: int = 1,
        keep_configs: bool = False,
    ):
        self.template_path = Path(template_path)
        self.runner_dir = Path(runner_dir).resolve()
        self.split_file = Path(split_file).resolve()
        self.algorithm = algorithm
        self.seed = seed
        self.run_id = run_id or f"{datetime.now():%Y%m%d_%H%M%S}" + (f"_seed{seed}" if seed is not None else "")
        self.bounds: List[Tuple[int, int]] = list(bounds) if bounds is not None else default_bounds()
        self.max_retries = max_retries
        self.retry_delay_s = retry_delay_s
        self.max_bad_fraction = max_bad_fraction
        self.subprocess_timeout_s = subprocess_timeout_s
        self.task_timeout_ms = task_timeout_ms
        self.worker_count = worker_count
        self.keep_configs = keep_configs

        if len(self.bounds) != N_PARAMS:
            raise ValueError(f"bounds mora imati {N_PARAMS} elemenata, a ima {len(self.bounds)}")
        if not (self.runner_dir / "src" / "bootstrap.js").exists():
            raise FileNotFoundError(f"Runner nije pronaden: {self.runner_dir / 'src' / 'bootstrap.js'}")
        if not self.split_file.exists():
            raise FileNotFoundError(f"Split datoteka ne postoji: {self.split_file}")

        self._template = json.loads(self.template_path.read_text(encoding="utf-8"))
        self._validate_template()
        self.split_sha256 = hashlib.sha256(self.split_file.read_bytes()).hexdigest()

        self._sem = threading.BoundedSemaphore(max(1, int(max_concurrent)))
        self._lock = threading.Lock()
        self.n_evals = 0
        self.n_search_evals = 0
        self.log_path = Path(log_dir) / f"{algorithm}_{self.run_id}.jsonl"
        self.log_path.parent.mkdir(parents=True, exist_ok=True)

        # Kes vec izracunatih evaluacija: kljuc je (vektor, dataset, pools, tasksources).
        # Ucitava se iz proslijedjenih logova, PLUS iz vlastitog log_path-a ako vec postoji (nastavak
        # nakon prekida s ISTIM run_id-jem). Time se izbjegava ponovno racunanje iste konfiguracije.
        self._cache: Dict[tuple, EvalResult] = {}
        self._cache_hits = 0
        sources = list(resume_from or [])
        if self.log_path.exists():
            sources.append(str(self.log_path))
        for src in sources:
            self._load_cache(src)
        if self._cache:
            print(f"[Evaluator] Ucitano {len(self._cache)} vec izracunatih 'search' evaluacija iz {len(sources)} log(ova).")

    def _cache_key(self, applied: List[int], dataset: str, pools, tasksources, tasks) -> tuple:
        return (
            tuple(applied), dataset,
            tuple(sorted(pools)) if pools is not None else None,
            tuple(sorted(tasksources)) if tasksources is not None else None,
            tuple(sorted(tasks)) if tasks is not None else None,
        )

    def _load_cache(self, path: str) -> None:
        p = Path(path)
        if not p.exists():
            return
        with open(p, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue  # zadnji redak moze biti prekinut ako je proces pao usred pisanja
                if row.get("tag") != "search" or not row.get("ok"):
                    continue  # kesiramo samo uspjesne evaluacije koristene za pretragu
                key = (
                    tuple(row["vector"]), row["dataset"],
                    tuple(sorted(row["pools"])) if row.get("pools") is not None else None,
                    tuple(sorted(row["tasksources"])) if row.get("tasksources") is not None else None,
                    tuple(sorted(row["tasks"])) if row.get("tasks") is not None else None,
                )
                self._cache[key] = EvalResult(
                    mse=row["mse"], ok=True, dataset=row["dataset"],
                    n_total=row.get("n_total", 0), n_used=row.get("n_used", 0),
                    n_error=row.get("n_error", 0), n_default=row.get("n_default", 0),
                    n_tasks=row.get("n_tasks", 0), attempts=row.get("attempts", 1),
                    split_sha256=row.get("split_sha256"),
                )

    # ------------------------------------------------------------------ predlozak / vektor
    def _validate_template(self) -> None:
        cfg = self._template[0]
        for key in SQL_CLAUSE_KEYS:
            if key not in cfg.get("SQL_CLAUSES_WEIGHT", {}):
                raise ValueError(f"Predlozak nema SQL_CLAUSES_WEIGHT.{key}")
        for key in STATIC_METHOD_KEYS:
            if key not in cfg.get("STATIC_METHOD_SETTINGS", {}):
                raise ValueError(f"Predlozak nema STATIC_METHOD_SETTINGS.{key}")
            default = cfg["STATIC_METHOD_SETTINGS"][key]["deduct"]
            if (default < 0) != (key in NEGATIVE_DEDUCT_KEYS):
                raise ValueError(f"Predlozak: predznak zadanog 'deduct' za {key} ({default}) ne odgovara NEGATIVE_DEDUCT_KEYS")

    def default_vector(self) -> List[int]:
        """Zadane tezine iz predloska (baza za usporedbu)."""
        cfg = self._template[0]
        return ([int(cfg["SQL_CLAUSES_WEIGHT"][k]) for k in SQL_CLAUSE_KEYS]
                + [int(cfg["STATIC_METHOD_SETTINGS"][k]["deduct"]) for k in STATIC_METHOD_KEYS])

    def _apply_vector(self, cfg: dict, vector: Sequence[float]) -> List[int]:
        """Upisuje vektor u konfiguraciju (zaokruzuje na cijele brojeve i ogranicava na granice). Vraca primijenjene vrijednosti."""
        if len(vector) != N_PARAMS:
            raise ValueError(f"Vektor mora imati {N_PARAMS} elemenata, a ima {len(vector)}")
        applied: List[int] = []
        for value, (lo, hi) in zip(vector, self.bounds):
            applied.append(int(min(max(round(float(value)), lo), hi)))
        for key, value in zip(SQL_CLAUSE_KEYS, applied[: len(SQL_CLAUSE_KEYS)]):
            cfg["SQL_CLAUSES_WEIGHT"][key] = value
        for key, value in zip(STATIC_METHOD_KEYS, applied[len(SQL_CLAUSE_KEYS):]):
            cfg["STATIC_METHOD_SETTINGS"][key]["deduct"] = value
        return applied

    def vector_to_named(self, vector: Sequence[float]) -> Dict[str, int]:
        cfg = copy.deepcopy(self._template[0])
        applied = self._apply_vector(cfg, vector)
        return dict(zip(PARAM_NAMES, applied))

    def to_grading_config(self, vector: Sequence[float]) -> list:
        """Vraca konfiguraciju u formatu za STVARNO ocjenjivanje rjesenja: lista s jednim objektom
        koji sadrzi samo GENERAL_SETTINGS / SQL_CLAUSES_WEIGHT / STATIC_METHOD_SETTINGS (identicno
        obliku produkcijskih config.json datoteka), s primijenjenim najboljim tezinama. Kljucevi
        vezani uz pretragu/runner (DATASET, SAMPLE_SIZE, SPLIT_FILE...) se ne pisu u izlaz - oni
        ovdje nemaju smisla jer se ne koriste pri stvarnom ocjenjivanju jednog rjesenja."""
        cfg = copy.deepcopy(self._template[0])
        self._apply_vector(cfg, vector)
        for k in SEARCH_ONLY_KEYS:
            cfg.pop(k, None)
        return [cfg]

    def save_grading_config(self, vector: Sequence[float], path: str) -> None:
        """Ispisuje to_grading_config(vector) kao citljiv JSON fajl na 'path'."""
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(self.to_grading_config(vector), indent=4, ensure_ascii=False), encoding="utf-8")

    def _build_config(self, vector, dataset, pools, tasksources, tasks, per_solution_out) -> Tuple[list, List[int]]:
        cfg_list = copy.deepcopy(self._template)
        cfg = cfg_list[0]
        for k in ("SAMPLE_SIZE", "_SAMPLE_SIZE_INFO"):  # ne postoje vise; runner ih ionako ignorira
            cfg.pop(k, None)
        cfg["SPLIT_FILE"] = self.split_file.as_posix()
        cfg["DATASET"] = dataset
        cfg["POOLS"] = list(pools) if pools is not None else None
        cfg["TASKSOURCES"] = list(tasksources) if tasksources is not None else None
        cfg["TASKS"] = list(tasks) if tasks is not None else None  # filtriranje po tocnim idtask vrijednostima
        cfg["TASK_TIMEOUT_MS"] = self.task_timeout_ms
        if self.worker_count is not None:
            cfg["WORKER_COUNT"] = int(self.worker_count)
        if per_solution_out:
            out = Path(per_solution_out).resolve()
            out.parent.mkdir(parents=True, exist_ok=True)
            cfg["PER_SOLUTION_OUT"] = out.as_posix()
        applied = self._apply_vector(cfg, vector)
        return cfg_list, applied

    # ------------------------------------------------------------------ pokretanje runnera
    def _run_once(self, cfg_list: list) -> Tuple[Optional[dict], str, str]:
        """Jedno pokretanje runnera. Vraca (parsirani JSON ili None, poruka greske ili '', zadnjih redaka stderr-a)."""
        fname = f"config_{uuid.uuid4().hex}.json"  # prefiks 'config_' aktivira GA nacin rada (cist stdout)
        cfg_path = self.runner_dir / "src" / "config" / fname
        cfg_path.parent.mkdir(parents=True, exist_ok=True)
        cfg_path.write_text(json.dumps(cfg_list), encoding="utf-8")
        try:
            p = subprocess.run(
                ["node", "src/bootstrap.js", fname, f"./src/config/{fname}"],
                cwd=str(self.runner_dir), capture_output=True, text=True,
                encoding="utf-8", errors="replace", timeout=self.subprocess_timeout_s,
            )
        except subprocess.TimeoutExpired:
            return None, f"subprocess timeout ({self.subprocess_timeout_s} s)", ""
        finally:
            if not self.keep_configs:
                try:
                    cfg_path.unlink()
                except OSError:
                    pass
        # Zadnjih 20 redaka stderr-a: rabbitmq.service.js ispisuje stvarne mrezne greske ovdje (console.error),
        # bez obzira na isGAMode, cak i kad runner ipak vrati ispravan JSON na stdout (npr. "no valid grader results").
        stderr_tail = "\n".join(p.stderr.strip().splitlines()[-20:]) if p.stderr and p.stderr.strip() else ""
        parsed = _parse_runner_output(p.stdout)
        if p.returncode != 0:
            err = (parsed or {}).get("error") or stderr_tail[-500:] or "unknown error"
            return parsed, f"runner exit {p.returncode}: {err}", stderr_tail
        if parsed is None:
            return None, "runner did not return a JSON result", stderr_tail
        return parsed, "", stderr_tail

    def _to_result(self, parsed: dict, dataset: str, attempt: int) -> EvalResult:
        mse = parsed.get("MSE:")
        n_total = int(parsed.get("n_total", 0) or 0)
        n_used = int(parsed.get("n_used", 0) or 0)
        ok = (isinstance(mse, (int, float)) and n_total > 0
              and n_used >= (1.0 - self.max_bad_fraction) * n_total)
        return EvalResult(
            mse=float(mse) if isinstance(mse, (int, float)) else None, ok=ok, dataset=dataset,
            n_total=n_total, n_used=n_used,
            n_error=int(parsed.get("n_error", 0) or 0), n_default=int(parsed.get("n_default", 0) or 0),
            n_tasks=int(parsed.get("n_tasks", 0) or 0), attempts=attempt,
            split_sha256=parsed.get("split_sha256"),
        )

    def _evaluate_config(self, cfg_list, dataset, max_retries, raise_on_invalid) -> EvalResult:
        t0 = time.time()
        total_attempts = max_retries + 1
        last: Optional[EvalResult] = None
        last_err = ""
        for attempt in range(1, total_attempts + 1):
            with self._sem:  # ograniceni broj istodobnih pokretanja runnera
                parsed, err, stderr_tail = self._run_once(cfg_list)
            if err and any(pat in err for pat in FATAL_PATTERNS):
                raise FatalEvaluationError(err)
            if parsed is not None and not err:
                res = self._to_result(parsed, dataset, attempt)
                if res.split_sha256 and res.split_sha256 != self.split_sha256:
                    raise FatalEvaluationError(
                        f"Split datoteka se promijenila tijekom rada (runner {res.split_sha256[:12]}..., ocekivano {self.split_sha256[:12]}...).")
                res.stderr_tail = stderr_tail
                if res.ok:
                    res.seconds = time.time() - t0
                    return res
                last = res
                last_err = f"nepotpuna evaluacija: n_used={res.n_used}/{res.n_total}, n_error={res.n_error}, n_default={res.n_default}"
            else:
                last_err = err
                if last is None:
                    last = EvalResult(mse=None, ok=False, dataset=dataset)
                last.stderr_tail = stderr_tail
            if attempt < total_attempts and self.retry_delay_s > 0:
                time.sleep(self.retry_delay_s * attempt)
        if last is None:
            last = EvalResult(mse=None, ok=False, dataset=dataset)
        last.ok = False
        last.attempts = total_attempts
        last.error = last_err
        last.seconds = time.time() - t0
        if raise_on_invalid:
            raise FatalEvaluationError(f"Evaluacija nije uspjela nakon {total_attempts} pokusaja: {last_err}")
        return last

    # ------------------------------------------------------------------ javno sucelje
    def evaluate(
        self,
        vector: Sequence[float],
        dataset: str = "train",
        *,
        pools: Optional[Sequence[int]] = None,
        tasksources: Optional[Sequence[int]] = None,
        tasks: Optional[Sequence[int]] = None,
        per_solution_out: Optional[str] = None,
        tag: str = "search",
        max_retries: Optional[int] = None,
        raise_on_invalid: bool = False,
    ) -> EvalResult:
        """Evaluira jednu konfiguraciju. Tijekom pretrage koristiti dataset='train' (zadano).
        Ako je ista konfiguracija (isti vektor/dataset/doseg) vec u kesu (npr. iz prekinutog
        pokretanja), rezultat se vraca odmah bez ponovnog pokretanja runnera.
        'tasks' je dodatni, rijetko koristen filter na TOCNE idtask vrijednosti (npr. [826, 840]) -
        za obicne Level 2/3 eksperimente koristiti pools/tasksources, ne ovo."""
        cfg = copy.deepcopy(self._template[0])
        applied = self._apply_vector(cfg, vector)
        if tag == "search" and not per_solution_out:
            key = self._cache_key(applied, dataset, pools, tasksources, tasks)
            cached = self._cache.get(key)
            if cached is not None:
                self._cache_hits += 1
                with self._lock:
                    self.n_evals += 1
                    self.n_search_evals += 1
                    cached = EvalResult(**{**cached.__dict__, "eval_index": self.n_evals, "search_index": self.n_search_evals})
                return cached
        cfg_list, applied = self._build_config(vector, dataset, pools, tasksources, tasks, per_solution_out)
        res = self._evaluate_config(cfg_list, dataset, self.max_retries if max_retries is None else max_retries, raise_on_invalid)
        self._record(res, applied, tag, pools, tasksources, tasks)
        if res.ok and tag == "search" and not per_solution_out:
            self._cache[self._cache_key(applied, dataset, pools, tasksources, tasks)] = res
        return res

    def evaluate_defaults(self, dataset: str = "train", **kwargs) -> EvalResult:
        """Zadane tezine iz predloska (baza za usporedbu)."""
        kwargs.setdefault("tag", "baseline")
        return self.evaluate(self.default_vector(), dataset, **kwargs)

    def evaluate_final(
        self, vector: Sequence[float], out_dir: str, label: str,
        datasets: Sequence[str] = ("train", "test"),
        pools: Optional[Sequence[int]] = None, tasksources: Optional[Sequence[int]] = None,
        tasks: Optional[Sequence[int]] = None,
    ) -> Dict[str, EvalResult]:
        """Zavrsna evaluacija (npr. na 'train' i 'test'), s izlazom po rjesenju. Neuspjeh se prijavljuje iznimkom, ne lazni MSE.

        Iznimka: kad je JEDAN od dataseta (obicno 'test') prazan jer je ciljani --tasks/--pools
        scope tako malen da je CIJELI zahvaceni task(ovi) splitom dodijeljen samo drugom subsetu
        (npr. jedan task od 3 rjesenja, sve u 'train', pa 'test' nema nijedno rjesenje za taj scope)
        - to NIJE infrastrukturna greska nego ocekivana posljedica premale podjele, pa se ne
        propagira iznimka: taj dataset dobije EvalResult(mse=None, ok=False) umjesto da srusi
        CIJELU finalizaciju (ukljucujuci dataset koji JEST uspio, npr. 'train')."""
        out = {}
        for ds in datasets:
            try:
                out[ds] = self.evaluate(
                    vector, ds, pools=pools, tasksources=tasksources, tasks=tasks, tag="final", raise_on_invalid=True,
                    per_solution_out=str(Path(out_dir) / f"{label}_{ds}_per_solution.csv"),
                )
            except FatalEvaluationError as e:
                if "Empty dataset" in str(e):
                    out[ds] = EvalResult(
                        mse=None, ok=False, dataset=ds,
                        error=f"nema rjesenja za dataset='{ds}' u ovom --tasks/--pools scope-u "
                              f"(cijeli zahvaceni task(ovi) su u splitu dodijeljeni samo drugom subsetu) - "
                              f"{e}",
                    )
                else:
                    raise
        return out

    def find_persistent_failures(self, dataset: str = "train", repeats: int = 2, out_dir: str = "output/pilot") -> List[int]:
        """
        Pilot: evaluira zadane tezine `repeats` puta bez ponavljanja i vraca idtograde rjesenja koja NISU 'ok' u SVIM pokusajima
        (npr. rjesenja koja ocjenjivac stalno ne stigne obraditi unutar limita). Ako takvih ima, evaluacije nikad nece biti 'ok'
        uz max_bad_fraction=0 - vidi upute u odgovoru.
        """
        bad_sets = []
        for i in range(repeats):
            path = Path(out_dir) / f"pilot_{dataset}_{i}.csv"
            self.evaluate(self.default_vector(), dataset, per_solution_out=str(path), tag="pilot", max_retries=0)
            with open(path, newline="", encoding="utf-8") as f:
                bad_sets.append({int(r["idtograde"]) for r in csv.DictReader(f) if r["status"] != "ok"})
        persistent = set.intersection(*bad_sets) if bad_sets else set()
        return sorted(persistent)

    # ------------------------------------------------------------------ bilježenje
    def _record(self, res: EvalResult, applied: List[int], tag: str, pools, tasksources, tasks=None) -> None:
        with self._lock:
            self.n_evals += 1
            res.eval_index = self.n_evals
            if tag == "search":
                self.n_search_evals += 1
                res.search_index = self.n_search_evals
            row = {
                "ts": datetime.now().isoformat(timespec="seconds"),
                "algorithm": self.algorithm, "run_id": self.run_id, "seed": self.seed, "tag": tag,
                "eval_index": res.eval_index, "search_index": res.search_index,
                "dataset": res.dataset, "pools": list(pools) if pools is not None else None,
                "tasksources": list(tasksources) if tasksources is not None else None,
                "tasks": list(tasks) if tasks is not None else None,
                "mse": res.mse, "ok": res.ok,
                "n_total": res.n_total, "n_used": res.n_used, "n_error": res.n_error, "n_default": res.n_default,
                "n_tasks": res.n_tasks, "attempts": res.attempts, "seconds": round(res.seconds, 2),
                "error": res.error, "split_sha256": res.split_sha256,
                "vector": applied, "params": dict(zip(PARAM_NAMES, applied)),
            }
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")


# ----------------------------------------------------------------------------------------------
# Analiza loga
# ----------------------------------------------------------------------------------------------
def load_log(path: str) -> List[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def best_so_far(rows: Sequence[dict], tag: str = "search") -> List[Tuple[int, float]]:
    """Krivulja (redni broj evaluacije, najbolji MSE do tada) - samo 'ok' evaluacije zadanog taga, redoslijedom zavrsetka."""
    curve, best = [], float("inf")
    for row in sorted((r for r in rows if r["tag"] == tag), key=lambda r: r["eval_index"]):
        if row["ok"] and row["mse"] is not None and row["mse"] < best:
            best = row["mse"]
        curve.append((row["search_index"] or row["eval_index"], best))
    return curve
