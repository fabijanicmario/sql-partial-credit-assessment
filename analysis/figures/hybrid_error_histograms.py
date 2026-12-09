"""Error distributions of the three hybrid methods (Supplementary Figure S5).

Rows: FER, ABU.  Columns: Hybrid 1, Hybrid 2, Hybrid 3.  Same input files as
hybrid_composite_figure.py (oof_score for H1/H2, finalpercentage for H3).
"""
import argparse

import matplotlib.pyplot as plt
import numpy as np

from hybrid_composite_figure import COLS, LETTERS, ROWS, load

BINS = np.arange(-100, 105, 5)


def main():
    ap = argparse.ArgumentParser()
    for r, _ in ROWS:
        for c, _ in COLS:
            ap.add_argument(f"--{r}-{c}", required=True)
    ap.add_argument("--out", default="FigureS5_error_histograms")
    a = ap.parse_args()

    plt.rcParams.update({"font.size": 9})
    fig, axes = plt.subplots(2, 3, figsize=(10, 5.6), sharex=True)
    i = 0
    for ri, (r, rname) in enumerate(ROWS):
        for ci, (c, cname) in enumerate(COLS):
            ax = axes[ri, ci]
            y, x = load(getattr(a, f"{r}_{c}"))
            e = x - y
            ax.hist(e, bins=BINS, color="#2563eb", alpha=0.75, edgecolor="white", linewidth=0.5)
            ax.axvline(e.mean(), color="#d97706", lw=1.4, label=f"MBE = {e.mean():.2f} pp".replace("-", "−"))
            for s in (-30, 30):
                ax.axvline(s, color="0.4", lw=0.8, ls="--")
            share = (np.abs(e) > 30).mean() * 100
            ax.text(0.03, 0.95, f"|error| > 30 pp: {share:.1f}%", transform=ax.transAxes,
                    va="top", fontsize=8, bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="0.8"))
            ax.legend(loc="upper right", fontsize=7.5, frameon=True)
            ax.set_title(f"({LETTERS[i]}) {rname}: {cname.split(' (')[0]}", fontsize=9)
            ax.grid(alpha=0.3)
            if ri == 1:
                ax.set_xlabel("Error (hybrid − teacher, pp)")
            if ci == 0:
                ax.set_ylabel("Number of submissions")
            i += 1
    fig.tight_layout()
    fig.savefig(a.out + ".png", dpi=300)
    fig.savefig(a.out + ".svg")
    print(f"Saved {a.out}.png and {a.out}.svg")


if __name__ == "__main__":
    main()
