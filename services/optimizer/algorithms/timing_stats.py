#!/usr/bin/env python3
"""
timing_stats.py - ispisuje precizne statistike vremena ocjenjivanja (polje "seconds" iz
evaluation.py JSONL loga) za jedan run. Koristi se za usporedbu --worker-count vrijednosti
na temelju stvarnog vremena round-trip prema runneru, umjesto rucnog mjerenja ukupnog
trajanja (koje uključuje GA overhead, ispis, checkpoint I/O i varira s opterecenjem baze).

Upotreba:
    py timing_stats.py output/evaluations/ga_wc8_test.jsonl
    py timing_stats.py output/evaluations/ga_wc16_test.jsonl

Usporedba dva loga odjednom (ispisuje i postotnu razliku prosjeka/medijana):
    py timing_stats.py output/evaluations/ga_wc8_test.jsonl output/evaluations/ga_wc16_test.jsonl
"""
import json
import statistics
import sys
from pathlib import Path


def load_seconds(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            if row.get("ok") and row.get("seconds") is not None:
                rows.append(row["seconds"])
    return rows


def summarize(path):
    secs = load_seconds(path)
    if not secs:
        print(f"{path}: nema uspjesnih evaluacija s 'seconds' poljem.")
        return None
    stats = {
        "n": len(secs),
        "mean": statistics.mean(secs),
        "median": statistics.median(secs),
        "stdev": statistics.stdev(secs) if len(secs) > 1 else 0.0,
        "min": min(secs),
        "max": max(secs),
        "total": sum(secs),
    }
    print(f"\n{path}")
    print(f"  broj evaluacija (OK):  {stats['n']}")
    print(f"  prosjek:               {stats['mean']:.2f}s")
    print(f"  medijan:               {stats['median']:.2f}s")
    print(f"  st.devijacija:         {stats['stdev']:.2f}s")
    print(f"  min / max:             {stats['min']:.2f}s / {stats['max']:.2f}s")
    print(f"  ukupno (zbroj):        {stats['total']:.1f}s ({stats['total']/60:.1f} min)")
    return stats


def main():
    if len(sys.argv) < 2:
        sys.exit("Upotreba: py timing_stats.py <log1.jsonl> [log2.jsonl]")

    results = [summarize(p) for p in sys.argv[1:]]

    if len(results) == 2 and all(results):
        a, b = results
        print("\n--- usporedba (prvi vs drugi log) ---")
        for key in ("mean", "median", "total"):
            if a[key] and b[key]:
                pct = (b[key] - a[key]) / a[key] * 100
                smjer = "sporiji" if pct > 0 else "brzi"
                print(f"  {key}: {a[key]:.2f} -> {b[key]:.2f}  ({abs(pct):.1f}% {smjer})")


if __name__ == "__main__":
    main()
