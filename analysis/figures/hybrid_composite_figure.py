"""
Composite figure of the three hybrid methods (replaces Figures 10-15).

Rows: FER, ABU.  Columns: Hybrid 1 (ML), Hybrid 2 (rule-based), Hybrid 3 (LLM arbiter).
Each panel: hybrid score vs. teacher score with a +/-20 pp band, the n, RMSE and ICC(2,1)
computed from the file, so the figure always matches the data.

Input files (semicolon or comma separated, decimal comma or point):
  Hybrid 1 / Hybrid 2: summary_scores.csv  -> column oof_score
  Hybrid 3:            summary_scores.csv  -> column finalpercentage (0-1 or 0-100)
Teacher score column: Teacher_score.

Example (Git Bash):
  python hybrid_composite_figure.py \
     --fer-h1 FER_h1/summary_scores.csv --fer-h2 FER_h2/summary_scores.csv --fer-h3 FER_h3/summary_scores.csv \
     --abu-h1 ABU_h1/summary_scores.csv --abu-h2 ABU_h2/summary_scores.csv --abu-h3 ABU_h3/summary_scores.csv \
     --out Figure_hybrids
Outputs: <out>.png (300 dpi) and <out>.svg
"""
import argparse

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

JITTER_PP, SEED = 1.2, 42
COLS = [("h1", "Hybrid method 1 (machine learning)"),
        ("h2", "Hybrid method 2 (rule-based fusion)"),
        ("h3", "Hybrid method 3 (LLM arbiter)")]
ROWS = [("fer", "FER"), ("abu", "ABU")]
LETTERS = "abcdef"


def read_any(path):
    for sep, dec in ((";", ","), (",", ".")):
        try:
            df = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
            if df.shape[1] > 1:
                return df
        except Exception:
            pass
    raise ValueError(f"Cannot read {path}")


def load(path):
    df = read_any(path)
    col = "oof_score" if "oof_score" in df.columns else "finalpercentage"
    y = pd.to_numeric(df["Teacher_score"], errors="coerce").to_numpy(float)
    x = pd.to_numeric(df[col], errors="coerce").to_numpy(float)
    if np.nanmax(x) > 1.5:
        x = x / 100.0
    x = np.clip(x, 0, 1)
    ok = ~(np.isnan(x) | np.isnan(y))
    return y[ok] * 100, x[ok] * 100


def icc21(y, x):
    M = np.column_stack([y, x]).astype(float)
    n, k = M.shape
    gm = M.mean()
    msr = k * ((M.mean(1) - gm) ** 2).sum() / (n - 1)
    msc = n * ((M.mean(0) - gm) ** 2).sum() / (k - 1)
    mse = ((M - M.mean(1, keepdims=True) - M.mean(0, keepdims=True) + gm) ** 2).sum() / ((n - 1) * (k - 1))
    return (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)


def panel(ax, y, x, rng):
    t = np.linspace(-5, 105, 2)
    ax.fill_between(t, t - 20, t + 20, color="#2e7d32", alpha=0.08, lw=0, label="±20 pp")
    ax.plot(t, t, ls="--", lw=0.8, color="grey")
    jy = y + rng.uniform(-JITTER_PP, JITTER_PP, len(y))
    jx = x + rng.uniform(-JITTER_PP, JITTER_PP, len(x))
    ax.scatter(jy, jx, s=10, alpha=0.45, color="#2563eb", edgecolors="none")
    rmse = np.sqrt(np.mean((x - y) ** 2))
    ax.text(0.03, 0.97, f"n = {len(y)}\nRMSE = {rmse:.2f} pp\nICC(2,1) = {icc21(y / 100, x / 100):.3f}",
            transform=ax.transAxes, va="top", ha="left", fontsize=8,
            bbox=dict(boxstyle="round,pad=0.3", fc="white", ec="0.8", alpha=0.9))
    ax.set_xlim(-5, 105)
    ax.set_ylim(-5, 105)
    ax.set_xticks([0, 25, 50, 75, 100])
    ax.set_yticks([0, 25, 50, 75, 100])
    ax.grid(alpha=0.3)
    ax.set_aspect("equal")


def main():
    ap = argparse.ArgumentParser()
    for r, _ in ROWS:
        for c, _ in COLS:
            ap.add_argument(f"--{r}-{c}")
    ap.add_argument("--out", default="Figure_hybrids")
    a = ap.parse_args()

    rng = np.random.default_rng(SEED)
    plt.rcParams.update({"font.size": 9})
    fig, axes = plt.subplots(2, 3, figsize=(10, 7.0), sharex=True, sharey=True)
    i = 0
    for ri, (r, rname) in enumerate(ROWS):
        for ci, (c, cname) in enumerate(COLS):
            ax = axes[ri, ci]
            path = getattr(a, f"{r}_{c}")
            if path:
                panel(ax, *load(path), rng)
            else:
                ax.text(0.5, 0.5, "no data", ha="center", va="center", transform=ax.transAxes)
            ax.set_title(f"({LETTERS[i]}) {rname}: {cname.split(' (')[0]}", fontsize=9)
            if ri == 1:
                ax.set_xlabel("Teacher score (%)")
            if ci == 0:
                ax.set_ylabel("Hybrid score (%)")
            i += 1
    handles, labels = axes[0, 0].get_legend_handles_labels()
    fig.tight_layout()
    fig.savefig(a.out + ".png", dpi=300)
    fig.savefig(a.out + ".svg")
    print(f"Saved {a.out}.png and {a.out}.svg")


if __name__ == "__main__":
    main()
