"""
Figure 5: Distribution of teacher scores by DA outcome (FER and ABU).

Input : ../data/figure5_da_vs_teacher.csv
        columns: institution, bin_order, teacher_score_bin, da_score,
                 count, n_institution, share_pct
Output: ../figures/Figure5_DA_vs_teacher.{png,pdf,svg}

Usage : python plot_figure5_da_vs_teacher.py
        python plot_figure5_da_vs_teacher.py --input path.csv --outdir path/
"""
import argparse
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "data" / "DA_figure5_da_vs_teacher.csv"
DEFAULT_OUTDIR = ROOT / "output" / "DA"

INSTITUTIONS = ["FER", "ABU"]          # panel order
COLORS = {0: "#2a78d6", 1: "#eb6834"}  # DA = 0 (blue), DA = 1 (orange)
INK, MUTED, GRID = "#1f1f1e", "#6b6a63", "#e4e3de"
# Explicit interval notation: boundary values belong to the higher range
BIN_LABELS = {"0–20": "(0,20)", "20–40": "[20,40)", "40–60": "[40,60)",
              "60–80": "[60,80)", "80–100": "[80,100)"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    ap.add_argument("--outdir", type=Path, default=DEFAULT_OUTDIR)
    ap.add_argument("--name", default="Figure5_DA_vs_teacher")
    ap.add_argument("--dpi", type=int, default=300)
    args = ap.parse_args()

    df = pd.read_csv(args.input, encoding="utf-8")
    args.outdir.mkdir(parents=True, exist_ok=True)

    plt.rcParams.update({
        "font.family": "DejaVu Sans", "font.size": 9,
        "axes.edgecolor": MUTED, "axes.labelcolor": INK,
        "xtick.color": MUTED, "ytick.color": MUTED,
    })

    fig, axs = plt.subplots(1, len(INSTITUTIONS), figsize=(7.2, 3.0), sharey=True)
    for ax, inst in zip(np.atleast_1d(axs), INSTITUTIONS):
        g = df[df.institution == inst]
        n = int(g.n_institution.iloc[0])
        wide = (g.pivot_table(index=["bin_order", "teacher_score_bin"],
                              columns="da_score", values="share_pct",
                              aggfunc="sum", fill_value=0)
                  .sort_index(level="bin_order"))
        labels = [BIN_LABELS.get(str(b), str(b)) for b in wide.index.get_level_values("teacher_score_bin")]
        x = np.arange(len(wide))
        bottom = np.zeros(len(wide))
        for da in (0, 1):
            vals = wide.get(da, pd.Series(0, index=wide.index)).to_numpy()
            ax.bar(x, vals, 0.72, bottom=bottom, color=COLORS[da],
                   edgecolor="white", linewidth=1, label=f"DA = {da}", zorder=3)
            bottom += vals

        ax.set_title(f"{inst} (n = {n:,})", fontsize=10, color=INK, loc="left")
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=7.5)
        ax.set_xlabel("Teacher score (% of max. points)")
        ax.yaxis.grid(True, color=GRID, linewidth=0.6, zorder=0)
        ax.set_axisbelow(True)
        for s in ("top", "right", "left"):
            ax.spines[s].set_visible(False)
        ax.tick_params(axis="y", length=0)

    axs[0].set_ylabel("Share of submissions (%)")
    axs[-1].legend(frameon=False, loc="upper left", fontsize=8.5)
    fig.tight_layout()

    for ext in ("png", "pdf", "svg"):
        out = args.outdir / f"{args.name}.{ext}"
        fig.savefig(out, dpi=args.dpi)
        print(f"saved {out}")


if __name__ == "__main__":
    main()
