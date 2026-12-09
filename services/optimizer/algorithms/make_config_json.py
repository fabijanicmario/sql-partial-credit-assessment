#!/usr/bin/env python3
"""
make_config_json.py - pretvara VEC GOTOV "_summary.txt" (PSO/BO/GA) u pravu config.json
datoteku za stvarno ocjenjivanje SQL rjesenja (format: GENERAL_SETTINGS / SQL_CLAUSES_WEIGHT /
STATIC_METHOD_SETTINGS, bez kljuceva vezanih na pretragu/runner kao DATASET ili SPLIT_FILE).

Koristiti kad vec IMATE zavrseno pokretanje (summary.txt postoji) i samo trebate "pravi" JSON,
bez ponovnog pokretanja pso_search.py/bo_search.py/ga_search.py (koji od sada taj JSON pisu
automatski u finalize() koraku, pod imenom '<run_id>_best_config.json').

Upotreba:
    py make_config_json.py --summary output/pso_seed42_summary.txt --out output/pso_seed42_best_config.json
    py make_config_json.py --summary output/bo_seed42_summary.txt   # zapis pored summary.txt, isti run_id
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluation import PARAM_NAMES, SQL_CLAUSE_KEYS, STATIC_METHOD_KEYS, SEARCH_ONLY_KEYS  # noqa: E402

PARAM_LINE_RE = re.compile(r"^\s*([a-zA-Z0-9_]+)\s*=\s*(-?\d+)\s*$")


def parse_summary(summary_path: Path) -> dict:
    """Izvlaci blok 'Najbolji parametri:' iz summary.txt. Vraca {param_name: int}."""
    lines = summary_path.read_text(encoding="utf-8").splitlines()
    params = {}
    in_block = False
    for line in lines:
        if line.strip().startswith("Najbolji parametri"):
            in_block = True
            continue
        if in_block:
            m = PARAM_LINE_RE.match(line)
            if m:
                params[m.group(1)] = int(m.group(2))
            elif line.strip() == "":
                continue
            else:
                break  # kraj bloka (npr. "Povijest (...)")
    missing = [p for p in PARAM_NAMES if p not in params]
    if missing:
        raise ValueError(f"U '{summary_path}' nisu pronadjeni svi parametri. Nedostaju: {missing}")
    return params


def build_config(template_path: Path, params: dict) -> list:
    cfg = json.loads(template_path.read_text(encoding="utf-8"))[0]
    for key in SQL_CLAUSE_KEYS:
        cfg["SQL_CLAUSES_WEIGHT"][key] = params[key]
    for key in STATIC_METHOD_KEYS:
        cfg["STATIC_METHOD_SETTINGS"][key]["deduct"] = params[key]
    for k in SEARCH_ONLY_KEYS:
        cfg.pop(k, None)
    return [cfg]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--summary", required=True, help="putanja do postojeceg '<run_id>_summary.txt'")
    ap.add_argument("--template", default=str(HERE.parent / "configs" / "config.template.static.json"))
    ap.add_argument("--out", default=None, help="izlazna JSON putanja (zadano: pored summary.txt, '<run_id>_best_config.json')")
    args = ap.parse_args()

    summary_path = Path(args.summary)
    if not summary_path.exists():
        sys.exit(f"Ne postoji: {summary_path}")
    template_path = Path(args.template)
    if not template_path.exists():
        sys.exit(f"Ne postoji predlozak: {template_path}")

    params = parse_summary(summary_path)
    config = build_config(template_path, params)

    if args.out:
        out_path = Path(args.out)
    else:
        name = summary_path.name
        suffix = "_summary.txt"
        base = name[: -len(suffix)] if name.endswith(suffix) else summary_path.stem
        out_path = summary_path.parent / f"{base}_best_config.json"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(config, indent=4, ensure_ascii=False), encoding="utf-8")
    print(f"Zapisano: {out_path}")


if __name__ == "__main__":
    main()
