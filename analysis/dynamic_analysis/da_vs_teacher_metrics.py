"""
da_teacher_rmse_icc.py
=======================
RMSE i ICC(2,1) između DA_score (automatska dinamička analiza) i
teacher_score (ocjena nastavnika), po uzoru na sql_summary_table.py
(ista definicija calc_rmse/calc_icc21/interpret_icc, isti stil grafa).

Za razliku od sql_summary_table.py ovdje se NE trenira nijedan model -
DA_score je već postojeći, izravno izračunat rezultat (iz dinamičke
analize), pa se samo uspoređuje s teacher_score kao dva "ocjenjivača"
(rater) nad istim rješenjima.

Izlaz:
  <o>_summary.csv  - RMSE i ICC(2,1) (+ CI, p-vrijednost) za cijeli skup
                     i, ako stupac "tasksourceid" postoji, po taskovima
  <o>_report.txt   - tekstualni sažetak
  <o>_plot.svg      - scatter (DA vs teacher) + distribucija grešaka

Zahtjevi:
  pip install pandas numpy scipy matplotlib

Ulazna datoteka je fiksirana na INPUT_PATH (ispod) - nema argumenata
naredbenog retka, samo pokreni:
  python da_teacher_rmse_icc.py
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
COL_DA = "DA_score"
COL_TEACHER = "teacher_score"
COL_SOURCE = "idtasksource"

# idtasksource: 1 = FER studentski SQL upiti, 2 = ABU studentski SQL upiti
SOURCE_LABELS = {1: "FER", 2: "ABU"}
SOURCE_COLORS = {1: "#2563eb", 2: "#f59e0b"}  # plava=FER, narancasta=ABU

INPUT_PATH = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'data', 'DA_za_analizu.csv')
OUTPUT_PREFIX = "DA_vs_teacher"
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 1. UCITAVANJE
# ---------------------------------------------------------------------------

def load_and_prepare(path: str) -> pd.DataFrame:
    """Ucitaj CSV, probajuci razne separatore/decimalne znakove (isti
    pristup kao u sql_summary_table.py), pretvori u float."""
    if not os.path.isfile(path):
        sys.exit(f"[GRESKA] Datoteka ne postoji na putanji koju Python vidi: '{path}' "
                 f"(apsolutno: '{os.path.abspath(path)}'). "
                 f"Provjeri radni direktorij iz kojeg pokrecas skriptu.")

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

                    has_cols = COL_DA in tmp.columns and COL_TEACHER in tmp.columns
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
        print(f"[GRESKA] Ne mogu ucitati '{path}' s valjanim stupcima "
              f"'{COL_DA}' i '{COL_TEACHER}'.")
        print("[DEBUG] Pokusaji parsiranja (encoding, separator, decimalni znak, stupci/greska):")
        for enc, sep, dec, cols_or_err, nrows, has_cols in attempts:
            sep_label = {";": "';'", ",": "','", "\t": "'\\t'"}[sep]
            print(f"   enc={enc:<10s} sep={sep_label:>6s} dec='{dec}'  redaka={nrows}  "
                 f"stupci_prisutni={has_cols}  -> {cols_or_err}")
        sys.exit(1)

    for col in (COL_DA, COL_TEACHER):
        df[col] = pd.to_numeric(df[col], errors="coerce")

    n_before = len(df)
    df = df.dropna(subset=[COL_DA, COL_TEACHER]).reset_index(drop=True)
    n_dropped = n_before - len(df)
    if n_dropped:
        print(f"[UPOZORENJE] Izbaceno {n_dropped} redaka s nedostajucim "
              f"{COL_DA}/{COL_TEACHER}.")

    # Dijagnostika raspona: oba stupca moraju biti u [0, 1] (udio bodova), jer
    # jedino tako je maksimalna moguca greska (DA - teacher) tocno 1. Ako je
    # raspon izvan [0, 1], neki redak ima sirove bodove ili krivu vrijednost
    # umjesto normaliziranog udjela - to treba ispraviti u ulaznoj tablici.
    for col in (COL_DA, COL_TEACHER):
        lo, hi = df[col].min(), df[col].max()
        flag = "  [!!! IZVAN [0,1] !!!]" if (lo < -1e-9 or hi > 1 + 1e-9) else ""
        print(f"[INFO] {col}: raspon [{lo:.4f}, {hi:.4f}]{flag}")

    out_of_range = df[(df[COL_DA] < -1e-9) | (df[COL_DA] > 1 + 1e-9) |
                       (df[COL_TEACHER] < -1e-9) | (df[COL_TEACHER] > 1 + 1e-9)]
    if len(out_of_range):
        print(f"[UPOZORENJE] {len(out_of_range)} redak(a) ima {COL_DA} ili "
              f"{COL_TEACHER} izvan [0,1] - RMSE/greska ce biti veca od 1 "
              f"upravo zbog ovih redaka. Primjer redaka (prvih 10):")
        cols_to_show = [c for c in (COL_DA, COL_TEACHER, COL_SOURCE) if c in out_of_range.columns]
        print(out_of_range[cols_to_show].head(10).to_string(index=False))

    print(f"[INFO] Ucitano {len(df)} redaka (nakon ciscenja).")
    return df


# ---------------------------------------------------------------------------
# 2. METRIKE: RMSE + ICC(2,1)  (identicno kao u sql_summary_table.py)
# ---------------------------------------------------------------------------

def calc_rmse(y_true, y_pred) -> float:
    return float(np.sqrt(((np.array(y_true) - np.array(y_pred)) ** 2).mean()))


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
        return {"Skupina": skupina, "n": len(yt), "RMSE": None, "RMSE_pp": None,
                "ICC_21": None, "ICC_21_CI": None, "ICC_21_p": None,
                "ICC_21_interpret": "premalo podataka"}
    r   = calc_rmse(yt, yp)
    icc = calc_icc21(yt, yp)
    return {
        "Skupina":          skupina,
        "n":                len(yt),
        "RMSE":             round(r, 4),
        "RMSE_pp":          round(r * 100, 2),
        "ICC_21":           icc["icc"],
        "ICC_21_CI":        f"[{icc['ci_lo']}, {icc['ci_hi']}]",
        "ICC_21_p":         icc["p"],
        "ICC_21_interpret": interpret_icc(icc["icc"]),
    }


# ---------------------------------------------------------------------------
# 3. SUMMARY TABLICA
# ---------------------------------------------------------------------------

def build_summary(df: pd.DataFrame) -> pd.DataFrame:
    rows = [metrics_row("Sva rjesenja (FER+ABU)", df[COL_TEACHER], df[COL_DA])]

    if COL_SOURCE in df.columns:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            sub = df[df[COL_SOURCE] == src_id]
            rows.append(metrics_row(label, sub[COL_TEACHER], sub[COL_DA]))

    if "tasksourceid" in df.columns:
        for tid in sorted(df["tasksourceid"].unique()):
            sub = df[df["tasksourceid"] == tid]
            rows.append(metrics_row(f"Task {tid}", sub[COL_TEACHER], sub[COL_DA]))

    if "pool" in df.columns:
        for pool in sorted(df["pool"].unique()):
            sub = df[df["pool"] == pool]
            rows.append(metrics_row(f"Pool {pool}", sub[COL_TEACHER], sub[COL_DA]))

    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 4. VIZUALIZACIJA (stil panela 1-2 iz sql_summary_table.py)
# ---------------------------------------------------------------------------

def plot_results(df: pd.DataFrame, output_path: str):
    FS = 1.2
    title_fs  = 12 * FS
    label_fs  = 10 * FS
    tick_fs   = 10 * FS
    legend_fs = 8  * FS

    rng = np.random.RandomState(42)
    j = 0.012

    def jit(arr):
        return arr + rng.uniform(-j, j, len(arr))

    fig = plt.figure(figsize=(14, 6))
    gs = gridspec.GridSpec(1, 2, figure=fig, wspace=0.30)

    yt = df[COL_TEACHER].values
    yp = df[COL_DA].values
    rmse = calc_rmse(yt, yp)
    icc = calc_icc21(yt, yp)

    has_source = COL_SOURCE in df.columns

    # 1) Scatter: DA_score vs teacher_score (obojeno po izvoru ako postoji)
    ax1 = fig.add_subplot(gs[0, 0])
    if has_source:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            color = SOURCE_COLORS.get(int(src_id), "#888888")
            sub = df[df[COL_SOURCE] == src_id]
            ax1.scatter(jit(sub[COL_TEACHER].values), jit(sub[COL_DA].values),
                        alpha=0.55, color=color, s=45, label=f"{label} (n={len(sub)})")
    else:
        ax1.scatter(jit(yt), jit(yp), alpha=0.55, color="#2563eb", s=45,
                    label=f"Rjesenja (n={len(df)})")
    ax1.plot([0, 1], [0, 1], "k--", lw=1, alpha=0.4)
    ax1.fill_between([0, 1], [-.2, .8], [.2, 1.2], alpha=0.07, color="green", label="+-20%")
    ax1.set_xlim(-0.05, 1.05); ax1.set_ylim(-0.05, 1.05)
    ax1.set_xlabel(COL_TEACHER, fontsize=label_fs)
    ax1.set_ylabel(COL_DA, fontsize=label_fs)
    ax1.set_title(f"{COL_DA} vs. {COL_TEACHER}\nRMSE={rmse:.4f}  ICC(2,1)={icc['icc']:.4f}",
                  fontsize=title_fs)
    ax1.tick_params(axis="both", labelsize=tick_fs)
    ax1.legend(fontsize=legend_fs); ax1.grid(True, alpha=0.3)

    # 2) Distribucija gresaka (obojeno po izvoru ako postoji)
    ax2 = fig.add_subplot(gs[0, 1])
    err_all = yp - yt
    if has_source:
        for src_id in sorted(df[COL_SOURCE].dropna().unique()):
            label = SOURCE_LABELS.get(int(src_id), f"idtasksource={src_id}")
            color = SOURCE_COLORS.get(int(src_id), "#888888")
            sub = df[df[COL_SOURCE] == src_id]
            sub_err = sub[COL_DA].values - sub[COL_TEACHER].values
            ax2.hist(sub_err, bins=20, color=color, alpha=0.6, edgecolor="white",
                      label=f"{label} (mean={sub_err.mean():.3f})")
    else:
        ax2.hist(err_all, bins=20, color="#2563eb", alpha=0.7, edgecolor="white",
                  label=f"Mean={err_all.mean():.3f}")
    ax2.axvline(0, color="black", lw=1.5, ls="--")
    ax2.set_xlabel(f"Error ({COL_DA} - {COL_TEACHER})", fontsize=label_fs)
    ax2.set_ylabel("Number of student SQL queries", fontsize=label_fs)
    ax2.set_title("Error distribution", fontsize=title_fs)
    ax2.tick_params(axis="both", labelsize=tick_fs)
    ax2.legend(fontsize=legend_fs); ax2.grid(True, alpha=0.3)

    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Graf spremljen: {output_path}")
    plt.close()


# ---------------------------------------------------------------------------
# 5. MAIN
# ---------------------------------------------------------------------------

def main():
    df = load_and_prepare(INPUT_PATH)

    summary = build_summary(df)
    summary_path = f"{OUTPUT_PREFIX}_summary.csv"
    summary.to_csv(summary_path, index=False)
    print(f"[INFO] Summary tablica spremljena: {summary_path}")

    overall = summary.iloc[0]
    report_lines = [
        "=" * 70,
        "DA_score vs teacher_score - RMSE i ICC(2,1)",
        "=" * 70,
        f"n (rjesenja):        {overall['n']}",
        f"RMSE:                {overall['RMSE']}",
        f"RMSE (p.b.):         {overall['RMSE_pp']}",
        f"ICC(2,1):            {overall['ICC_21']}  ({overall['ICC_21_interpret']})",
        f"ICC(2,1) 95% CI:     {overall['ICC_21_CI']}",
        f"ICC(2,1) p-vrij.:    {overall['ICC_21_p']}",
        "",
    ]
    for src_id, label in SOURCE_LABELS.items():
        row = summary[summary["Skupina"] == label]
        if len(row):
            r = row.iloc[0]
            report_lines += [
                f"--- {label} (idtasksource={src_id}) ---",
                f"n:                   {r['n']}",
                f"RMSE:                {r['RMSE']}",
                f"ICC(2,1):            {r['ICC_21']}  ({r['ICC_21_interpret']})",
                "",
            ]
    report_lines += [
        "Puna tablica (sve skupine, ukljucujuci FER/ABU i tasksourceid/pool ako postoje):",
        summary.to_string(index=False),
    ]
    report_path = f"{OUTPUT_PREFIX}_report.txt"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write("\n".join(report_lines))
    print(f"[INFO] Tekstualni izvjestaj spremljen: {report_path}")
    print("\n".join(report_lines))

    plot_path = f"{OUTPUT_PREFIX}_plot.svg"
    plot_results(df, plot_path)


if __name__ == "__main__":
    main()