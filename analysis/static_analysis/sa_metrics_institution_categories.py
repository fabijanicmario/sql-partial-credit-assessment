"""
sa_teacher_rmse_icc.py
=======================
RMSE, MAE, MBE i ICC(2,1) izmedu SA_score (rezultat SQL-grading algoritma:
GA/PSO/BO) i teacher_score (ocjena nastavnika), za razinu analize u kojoj se
zadaci dijele i po INSTITUCIJI (FER/ABU) i po KATEGORIJI (pool).

Ulazna tablica: SA_za_analizu_po_kategorijama_i_institucijama.csv
Stupci:
  idtograde, idtasksource, idtask, pool, train, teacher_feedback,
  grader_feedback, max_points, teacher_points, gradergradedpoints,
  teacher_score, SA_score_GA, SA_score_PSO, SA_score_BO
(teacher_score i svi SA_score_* stupci su vec gotovi udjeli u [0, 1].)

idtasksource: 1 = FER studentski SQL upiti, 2 = ABU studentski SQL upiti

Skripta racuna metrike ZASEBNO za svaki algoritam (GA, PSO, BO), uspored-
jujuci SA_score_<ALG> s teacher_score, i to na vise razina detaljnosti:
  - sve zajedno (FER+ABU)
  - po instituciji (FER, ABU)
  - po poolu (FER+ABU zajedno, po poolu)
  - po instituciji I poolu zajedno (npr. "FER - Pool 2", "ABU - Pool 2")

Izlaz (po svakom algoritmu <ALG> = GA/PSO/BO):
  SA_vs_teacher_<ALG>_summary.csv  - tablica svih gornjih razina
  SA_vs_teacher_<ALG>_report.txt   - tekstualni sazetak
  SA_vs_teacher_<ALG>_plot.svg     - scatter (SA vs teacher) + distribucija
                                     gresaka, obojeno po instituciji

Zahtjevi:
  pip install pandas numpy scipy matplotlib

Ulazna datoteka je fiksirana (ispod) - nema argumenata naredbenog retka,
samo pokreni:
  python sa_teacher_rmse_icc.py
"""

import sys
import os
import numpy as np
import pandas as pd
from scipy import stats
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec

# ---------------------------------------------------------------------------
COL_TEACHER = "teacher_score"
COL_SOURCE = "idtasksource"
COL_POOL = "pool"

# Jedna ulazna tablica, tri algoritamska stupca koja se usporedjuju zasebno
DATA_DIR = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'data')
INPUT_FILE = "SA_za_analizu_po_kategorijama_i_institucijama.csv"

ALGO_COLUMNS = {
    "GA":  "SA_score_GA",
    "PSO": "SA_score_PSO",
    "BO":  "SA_score_BO",
}
ALGO_COLORS = {"GA": "#4472C4", "PSO": "#70AD47", "BO": "#7030A0"}

# idtasksource: 1 = FER studentski SQL upiti, 2 = ABU studentski SQL upiti
SOURCE_LABELS = {1: "FER", 2: "ABU"}
SOURCE_COLORS = {1: "#2563eb", 2: "#f59e0b"}  # plava=FER, narancasta=ABU

OUTPUT_DIR = "Po kategorijama i institucijama"
OUTPUT_PREFIX = "SA_vs_teacher"
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 1. UCITAVANJE
# ---------------------------------------------------------------------------

def load_and_prepare(path: str, score_cols: list) -> pd.DataFrame:
    """Ucitaj CSV, probajuci razne encodinge/separatore/decimalne znakove."""
    if not os.path.isfile(path):
        sys.exit(f"[GRESKA] Datoteka ne postoji na putanji koju Python vidi: '{path}' "
                 f"(apsolutno: '{os.path.abspath(path)}'). "
                 f"Provjeri radni direktorij iz kojeg pokrecas skriptu.")

    required = [COL_TEACHER] + score_cols
    attempts = []
    df = None
    for enc in ("utf-8-sig", "cp1250", "cp1252", "latin1"):
        for sep in (";", ",", "\t"):
            for dec in (",", "."):
                try:
                    tmp = pd.read_csv(path, sep=sep, decimal=dec, encoding=enc)
                    tmp.columns = [str(c).strip() for c in tmp.columns]
                    tmp = tmp.loc[:, ~tmp.columns.str.match(r"^Unnamed", na=False) |
                                      tmp.notna().any(axis=0)]
                    tmp = tmp.dropna(axis=1, how="all")

                    has_cols = all(c in tmp.columns for c in required)
                    attempts.append((enc, sep, dec, list(tmp.columns), len(tmp), has_cols))

                    if has_cols and len(tmp) >= 1:
                        df = tmp
                        break
                except Exception as e:
                    attempts.append((enc, sep, dec, f"ERROR: {e}", None, False))
                    continue
            if df is not None:
                break
        if df is not None:
            break

    if df is None:
        print(f"[GRESKA] Ne mogu ucitati '{path}' s valjanim stupcima {required}.")
        print("[DEBUG] Pokusaji parsiranja (encoding, separator, decimalni znak, stupci/greska):")
        for enc, sep, dec, cols_or_err, nrows, has_cols in attempts:
            sep_label = {";": "';'", ",": "','", "\t": "'\\t'"}[sep]
            print(f"   enc={enc:<10s} sep={sep_label:>6s} dec='{dec}'  redaka={nrows}  "
                 f"stupci_prisutni={has_cols}  -> {cols_or_err}")
        sys.exit(1)

    for col in required:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    if COL_POOL in df.columns:
        df[COL_POOL] = pd.to_numeric(df[COL_POOL], errors="coerce")
    if COL_SOURCE in df.columns:
        df[COL_SOURCE] = pd.to_numeric(df[COL_SOURCE], errors="coerce")

    n_before = len(df)
    df = df.dropna(subset=required).reset_index(drop=True)
    n_dropped = n_before - len(df)
    if n_dropped:
        print(f"[UPOZORENJE] Izbaceno {n_dropped} redaka s nedostajucim "
              f"vrijednostima u {required}.")

    # Dijagnostika raspona: svi score stupci trebaju biti u [0, 1].
    for col in required:
        lo, hi = df[col].min(), df[col].max()
        flag = "  [!!! IZVAN [0,1] !!!]" if (lo < -1e-9 or hi > 1 + 1e-9) else ""
        print(f"[INFO] {col}: raspon [{lo:.4f}, {hi:.4f}]{flag}")

    out_of_range_mask = pd.Series(False, index=df.index)
    for col in required:
        out_of_range_mask |= (df[col] < -1e-9) | (df[col] > 1 + 1e-9)
    out_of_range = df[out_of_range_mask]
    if len(out_of_range):
        print(f"[UPOZORENJE] {len(out_of_range)} redak(a) ima neki score stupac "
              f"izvan [0,1]. Primjer redaka (prvih 10):")
        cols_to_show = [c for c in required + [COL_SOURCE, COL_POOL] if c in out_of_range.columns]
        print(out_of_range[cols_to_show].head(10).to_string(index=False))

    print(f"[INFO] Ucitano {len(df)} redaka (nakon ciscenja).")
    return df


# ---------------------------------------------------------------------------
# 2. METRIKE: RMSE, MAE, MBE + ICC(2,1)
# ---------------------------------------------------------------------------

def calc_rmse(y_true, y_pred) -> float:
    return float(np.sqrt(((np.array(y_true) - np.array(y_pred)) ** 2).mean()))


def calc_mae(y_true, y_pred) -> float:
    return float(np.abs(np.array(y_pred) - np.array(y_true)).mean())


def calc_mbe(y_true, y_pred) -> float:
    """Mean Bias Error (signed): pred - true."""
    return float((np.array(y_pred) - np.array(y_true)).mean())


def calc_icc21(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """ICC(2,1) - two-way random, absolute agreement."""
    ratings    = np.column_stack([y_true, y_pred])
    n, k       = ratings.shape
    grand_mean = ratings.mean()

    SS_rows = k * ((ratings.mean(axis=1) - grand_mean) ** 2).sum()
    SS_cols = n * ((ratings.mean(axis=0) - grand_mean) ** 2).sum()
    SS_err  = ((ratings - grand_mean) ** 2).sum() - SS_rows - SS_cols

    MS_r = SS_rows / (n - 1)
    MS_c = SS_cols / (k - 1)
    MS_e = SS_err  / ((n - 1) * (k - 1))

    denom = MS_r + (k-1)*MS_e + k*(MS_c - MS_e)/n
    val   = (MS_r - MS_e) / denom if denom else 0.0

    F   = MS_r / MS_e if MS_e else np.inf
    p   = float(1 - stats.f.cdf(F, n-1, (n-1)*(k-1)))

    alpha = 0.05
    F_lo  = F / stats.f.ppf(1-alpha/2, n-1, (n-1)*(k-1))
    F_hi  = F * stats.f.ppf(1-alpha/2, (n-1)*(k-1), n-1)
    adj   = k * (MS_c - MS_e) / (MS_e * n)
    ci_lo = float(np.clip((F_lo-1)/(F_lo+(k-1)+adj), -1, 1))
    ci_hi = float(np.clip((F_hi-1)/(F_hi+(k-1)+adj), -1, 1))

    return {"icc": round(float(np.clip(val,-1,1)), 4),
            "ci_lo": round(ci_lo, 4),
            "ci_hi": round(ci_hi, 4),
            "p": round(p, 6)}


def interpret_icc(v: float) -> str:
    if v < 0:    return "Los (neg.)"
    if v < 0.50: return "Los"
    if v < 0.75: return "Umjeren"
    if v < 0.90: return "Dobar"
    return "Odlican"


def metrics_row(skupina: str, yt, yp) -> dict:
    yt, yp = np.array(yt, dtype=float), np.array(yp, dtype=float)
    if len(yt) < 4:
        return {"Skupina": skupina, "n": len(yt), "RMSE": None, "MAE": None,
                "MBE": None, "ICC_21": None, "ICC_21_CI": None, "ICC_21_p": None,
                "ICC_21_interpret": "premalo podataka"}
    icc = calc_icc21(yt, yp)
    return {
        "Skupina":          skupina,
        "n":                len(yt),
        "RMSE":             round(calc_rmse(yt, yp), 4),
        "MAE":              round(calc_mae(yt, yp), 4),
        "MBE":              round(calc_mbe(yt, yp), 4),
        "ICC_21":           icc["icc"],
        "ICC_21_CI":        f"[{icc['ci_lo']}, {icc['ci_hi']}]",
        "ICC_21_p":         icc["p"],
        "ICC_21_interpret": interpret_icc(icc["icc"]),
    }


# ---------------------------------------------------------------------------
# 3. SUMMARY TABLICA (sve, po instituciji, po poolu, po instituciji x poolu)
# ---------------------------------------------------------------------------

def build_summary(df: pd.DataFrame, sa_col: str) -> pd.DataFrame:
    rows = [metrics_row("Sve (FER+ABU)", df[COL_TEACHER], df[sa_col])]

    has_source = COL_SOURCE in df.columns
    has_pool = COL_POOL in df.columns

    if has_source:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            sub = df[df[COL_SOURCE] == src_id]
            rows.append(metrics_row(label, sub[COL_TEACHER], sub[sa_col]))

    if has_pool:
        for pool in sorted(df[COL_POOL].dropna().unique()):
            sub = df[df[COL_POOL] == pool]
            rows.append(metrics_row(f"Pool {int(pool)}", sub[COL_TEACHER], sub[sa_col]))

    if has_source and has_pool:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            for pool in sorted(df[COL_POOL].dropna().unique()):
                sub = df[(df[COL_SOURCE] == src_id) & (df[COL_POOL] == pool)]
                if len(sub) == 0:
                    continue
                rows.append(metrics_row(f"{label} - Pool {int(pool)}", sub[COL_TEACHER], sub[sa_col]))

    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 4. VIZUALIZACIJA (scatter + distribucija gresaka, obojeno po instituciji)
# ---------------------------------------------------------------------------

def plot_results(df: pd.DataFrame, sa_col: str, algo_label: str, output_path: str):
    FS = 1.2
    title_fs  = 12 * FS
    label_fs  = 10 * FS
    tick_fs   = 10 * FS
    legend_fs = 8  * FS

    rng = np.random.RandomState(42)
    j = 0.025

    def jit(arr):
        return arr + rng.uniform(-j, j, len(arr))

    fig = plt.figure(figsize=(14, 6))
    gs = gridspec.GridSpec(1, 2, figure=fig, wspace=0.30)

    yt = df[COL_TEACHER].values
    yp = df[sa_col].values
    rmse = calc_rmse(yt, yp)
    icc = calc_icc21(yt, yp)

    has_source = COL_SOURCE in df.columns

    # 1) Scatter: SA_score_<ALG> vs teacher_score (obojeno po instituciji)
    # Male, neprozirne tocke + jitter: mnostvo rjesenja na istom mjestu se
    # vidi kao gust "oblak" tocaka (veca gustoca = vise rjesenja), umjesto
    # da se izgubi u prozirnosti kad se puno tocaka preklapa.
    ax1 = fig.add_subplot(gs[0, 0])
    if has_source:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            color = SOURCE_COLORS.get(int(src_id), "#888888")
            sub = df[df[COL_SOURCE] == src_id]
            ax1.scatter(jit(sub[COL_TEACHER].values), jit(sub[sa_col].values),
                        alpha=1.0, color=color, s=6, label=f"{label} (n={len(sub)})")
    else:
        ax1.scatter(jit(yt), jit(yp), alpha=1.0, color=ALGO_COLORS.get(algo_label, "#2563eb"),
                    s=6, label=f"Rjesenja (n={len(df)})")
    ax1.plot([0, 1], [0, 1], "k--", lw=1, alpha=0.4)
    ax1.fill_between([0, 1], [-.2, .8], [.2, 1.2], alpha=0.07, color="green", label="+-20%")
    ax1.set_xlim(-0.05, 1.05); ax1.set_ylim(-0.05, 1.05)
    ax1.set_xlabel(COL_TEACHER, fontsize=label_fs)
    ax1.set_ylabel(sa_col, fontsize=label_fs)
    ax1.set_title(f"{sa_col} vs. {COL_TEACHER}  [{algo_label}]\n"
                  f"RMSE={rmse:.4f}  ICC(2,1)={icc['icc']:.4f}", fontsize=title_fs)
    ax1.tick_params(axis="both", labelsize=tick_fs)
    ax1.legend(fontsize=legend_fs); ax1.grid(True, alpha=0.3)

    # 2) Distribucija gresaka (obojeno po instituciji)
    ax2 = fig.add_subplot(gs[0, 1])
    err_all = yp - yt
    if has_source:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            color = SOURCE_COLORS.get(int(src_id), "#888888")
            sub = df[df[COL_SOURCE] == src_id]
            sub_err = sub[sa_col].values - sub[COL_TEACHER].values
            ax2.hist(sub_err, bins=20, color=color, alpha=0.6, edgecolor="white",
                      label=f"{label} (mean={sub_err.mean():.3f})")
    else:
        ax2.hist(err_all, bins=20, color=ALGO_COLORS.get(algo_label, "#2563eb"), alpha=0.7,
                  edgecolor="white", label=f"Mean={err_all.mean():.3f}")
    ax2.axvline(0, color="black", lw=1.5, ls="--")
    ax2.set_xlabel(f"Error ({sa_col} - {COL_TEACHER})", fontsize=label_fs)
    ax2.set_ylabel("Number of student SQL queries", fontsize=label_fs)
    ax2.set_title(f"Error distribution [{algo_label}]", fontsize=title_fs)
    ax2.tick_params(axis="both", labelsize=tick_fs)
    ax2.legend(fontsize=legend_fs); ax2.grid(True, alpha=0.3)

    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Graf spremljen: {output_path}")
    plt.close()


def plot_results_per_pool(df: pd.DataFrame, sa_col: str, algo_label: str, prefix: str):
    """Generira zaseban scatter+histogram graf za svaki pool - s ~10000
    rjesenja ukupno na jednom grafu se tocke previse preklapaju (overplotting),
    pa je po poolu (par stotina do ~2000 tocaka) uzorak puno citljiviji."""
    if COL_POOL not in df.columns:
        print("[UPOZORENJE] Nema stupca 'pool' - preskacem grafove po poolu.")
        return

    pools = sorted(df[COL_POOL].dropna().unique())
    for pool in pools:
        sub = df[df[COL_POOL] == pool].reset_index(drop=True)
        if len(sub) < 4:
            print(f"[UPOZORENJE] Pool {int(pool)}: premalo tocaka ({len(sub)}), graf preskocen.")
            continue
        pool_path = f"{prefix}_pool{int(pool)}_plot.svg"
        plot_results(sub, sa_col, f"{algo_label}, Pool {int(pool)}", pool_path)


# ---------------------------------------------------------------------------
# 5. OBRADA JEDNOG ALGORITMA (GA / PSO / BO)
# ---------------------------------------------------------------------------

def process_algorithm(df: pd.DataFrame, algo_label: str, sa_col: str):
    print("\n" + "#" * 70)
    print(f"# Algoritam: {algo_label}  (stupac: {sa_col})")
    print("#" * 70)

    sub = df.dropna(subset=[sa_col]).reset_index(drop=True)
    if len(sub) < len(df):
        print(f"[UPOZORENJE] {len(df) - len(sub)} redak(a) nema vrijednost u {sa_col}, izbaceno.")

    summary = build_summary(sub, sa_col)
    prefix = os.path.join(OUTPUT_DIR, f"{OUTPUT_PREFIX}_{algo_label}")

    summary_path = f"{prefix}_summary.csv"
    summary.to_csv(summary_path, index=False)
    print(f"[INFO] Summary tablica spremljena: {summary_path}")

    overall = summary.iloc[0]
    report_lines = [
        "=" * 70,
        f"SA_score_{algo_label} vs teacher_score - RMSE, MAE, MBE i ICC(2,1)",
        "=" * 70,
        f"n (rjesenja):        {overall['n']}",
        f"RMSE:                {overall['RMSE']}",
        f"MAE:                 {overall['MAE']}",
        f"MBE:                 {overall['MBE']}",
        f"ICC(2,1):            {overall['ICC_21']}  ({overall['ICC_21_interpret']})",
        f"ICC(2,1) 95% CI:     {overall['ICC_21_CI']}",
        f"ICC(2,1) p-vrij.:    {overall['ICC_21_p']}",
        "",
        "Puna tablica (sve, po instituciji, po poolu, po instituciji x poolu):",
        summary.to_string(index=False),
    ]
    report_path = f"{prefix}_report.txt"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write("\n".join(report_lines))
    print(f"[INFO] Tekstualni izvjestaj spremljen: {report_path}")
    print("\n".join(report_lines))

    plot_path = f"{prefix}_plot.svg"
    plot_results(sub, sa_col, algo_label, plot_path)

    plot_results_per_pool(sub, sa_col, algo_label, prefix)


# ---------------------------------------------------------------------------
# 6. MAIN
# ---------------------------------------------------------------------------

def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    input_path = os.path.join(DATA_DIR, INPUT_FILE)
    df = load_and_prepare(input_path, list(ALGO_COLUMNS.values()))

    for algo_label, sa_col in ALGO_COLUMNS.items():
        process_algorithm(df, algo_label, sa_col)


if __name__ == "__main__":
    main()
