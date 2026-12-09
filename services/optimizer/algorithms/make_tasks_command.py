#!/usr/bin/env python3
"""
make_tasks_command.py - iz split_tasks.csv izvuce sve idtask vrijednosti i ispise spremnu
naredbu za ga_search.py/pso_search.py/bo_search.py s popunjenim --tasks argumentom.

Upotreba:
    py make_tasks_command.py --split ./split_pool1_combined/split_tasks.csv --run-id ga_abu_pool1
    py make_tasks_command.py --split ./split_pool2_combined/split_tasks.csv --run-id bo_abu_pool2 --algo bo

Dodatni argumenti nakon '--' prosljeduju se naredbi kakvi jesu (npr. --population, --target-generations):
    py make_tasks_command.py --split ./split_pool1_combined/split_tasks.csv --run-id ga_abu_pool1 -- --population 10
"""
import argparse
import csv
import sys
from pathlib import Path


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--split", required=True, help="putanja do split_tasks.csv iz kojeg se uzimaju idtask vrijednosti")
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--algo", choices=["ga", "pso", "bo"], default="ga")
    ap.add_argument("extra", nargs=argparse.REMAINDER, help="dodatni argumenti za naredbu (nakon '--')")
    args = ap.parse_args()

    split_path = Path(args.split)
    if not split_path.exists():
        sys.exit(f"Ne postoji: {split_path}")

    with open(split_path, newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        if "idtask" not in (reader.fieldnames or []):
            sys.exit(f"'{split_path}' nema stupac 'idtask' - je li to stvarno izlaz make_split.py-a?")
        tasks = [row["idtask"] for row in reader]

    if not tasks:
        sys.exit(f"'{split_path}' nema redaka s podacima.")

    extra = [a for a in args.extra if a != "--"]
    script = {"ga": "ga_search.py", "pso": "pso_search.py", "bo": "bo_search.py"}[args.algo]

    parts = [
        "py", script,
        "--run-id", args.run_id,
        "--split", str(split_path),
        "--tasks", *tasks,
        *extra,
    ]
    print(" ".join(parts))
    print(f"\n({len(tasks)} zadataka iz '{split_path}')", file=sys.stderr)


if __name__ == "__main__":
    main()
