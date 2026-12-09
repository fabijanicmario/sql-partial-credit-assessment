"""
rule_based_fusion.py
=====================
Druga hibridna metoda kombiniranja automatskih ocjena SQL rješenja (DA, SA,
LLM, LLM_confidence) u finalnu ocjenu — TRANSPARENTNA, pravilima/formulom
vođena fuzija (rule-based / weighted linear fusion), za razliku od ML
ansambla iz prve hibridne metode.

Sve metode ovdje daju EKSPLICITNU, čitljivu formulu — težine i/ili
parametri se ili postavljaju ručno (heuristika) ili uče grid-searchem /
OLS-om na malom broju parametara, ali konačna formula se uvijek može
napisati u jednom retku i objasniti bez pozivanja na "crnu kutiju".

Metode:
  1. equal                  – (SA+LLM)/2
  2. conf_linear            – conf·LLM + (1-conf)·SA
  3. grid_2w                – w_sa·SA + (1-w_sa)·LLM, w_sa naučen grid-searchem
  4. grid_conf_alpha        – SA + α·conf·(LLM-SA), α naučen grid-searchem
  5. grid_2w_da_floor       – kao 3, uz DA-pod: ako DA ≥ DA_FLOOR_ABOVE,
                              ocjena je najmanje f (w_sa i f naučeni zajedno)
  6. ols_linear             – obična (neregularizirana) linearna regresija
                              na DA/SA/LLM(/confidence)

Svi parametri (w_sa, α, f, OLS koeficijenti) uče se isključivo na trening
dijelu svakog folda (minimizacija RMSE-a na trening skupu).

DA-pod (metoda 5): ako je DA_score ≥ DA_FLOOR_ABOVE (default 0.90; upit vraća
točan rezultat), finalna ocjena je najmanje f, gdje se f uči iz podataka.
Temelji se na opažanju da nastavnici rješenjima s DA = 1 gotovo uvijek daju
punu ocjenu, dok rješenjima s DA ≈ 0 daju cijeli raspon ocjena (DA je
asimetričan signal: pouzdan kad kaže "radi", nepouzdan kad kaže "ne radi").
Rješenja s DA = -1 ("nepoznato") ne ulaze u DA-pod.

(Ranija verzija koristila je DA-veto — ako je DA ≈ 0, ocjena ≤ 0,30. Uklonjen
je jer na FER i ABU podacima znatno pogoršava rezultate: nastavnici velikom
dijelu rješenja s DA ≈ 0 daju djelomične ili pune bodove.)

ODABIR METODE: po SELECTION_METRIC (zadano "icc" — najviši CV ICC(2,1),
pri izjednačenju niži CV RMSE), isto kao u prvoj hibridnoj metodi.

RUČNI PREGLED: kriteriji A–H i pravilo "najmanje MIN_CRITERIA kriterija",
identično prvoj hibridnoj metodi. Kriterij H koristi OOF predikciju
odabrane metode, pa se označavanje radi tek nakon CV-a. Računa se samo ako
je MANUAL_REVIEW = True (ili --manual-review); inače se ne traže ni ne
označavaju sumnjiva rješenja, a izlazi idu u podfolder NO_REVIEW_SUBDIR.

PAIRED BOOTSTRAP: razlika ICC(2,1) odabrane metode prema DA, SA i LLM
(oba ICC-a prema nastavniku; N_BOOT ponavljanja, seed BOOT_SEED, 95%
percentilni interval), identično prvoj hibridnoj metodi.

Izlaz:
  <o>_scores.csv   – po-rješenje: ocjene + predviđanja svih metoda + flag
  <o>_summary.csv  – OOF/CV RMSE i ICC(2,1) po skupinama, metodama i taskovima
  <o>_bootstrap.csv – paired bootstrap razlike ICC(2,1) odabrane metode
                      prema DA, SA i LLM
  <o>_report.txt   – tekstualni sažetak, UKLJUČUJUĆI točnu formulu/parametre
                      svake metode i dijagnostiku velikih odstupanja
  <o>_plot.svg     – vizualizacija (odabrana metoda + usporedba svih metoda)

Zahtjevi:
  pip install pandas scikit-learn scipy matplotlib

Upotreba:
  python rule_based_fusion.py --input data.csv
  python rule_based_fusion.py --input data.csv --output rezultati --da-floor-above 0.95
  python rule_based_fusion.py --manual-review        (s označavanjem za ručni pregled)
"""

import sys
import os
import warnings
import argparse
import numpy as np
import pandas as pd
from scipy import stats
from sklearn.linear_model import LinearRegression
from sklearn.model_selection import KFold, GroupKFold

# --- Analiza osjetljivosti: CV grupiran po zadatku (GroupKFold po idtask) ---
GROUP_CV = False


def _groups(df):
    """ID zadatka za GroupKFold: sva rješenja istog zadatka uvijek su u istom foldu."""
    if "idtask" not in df.columns:
        raise SystemExit("Za --group-cv ulazni CSV mora imati stupac 'idtask'.")
    return df["idtask"].values

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec

warnings.filterwarnings("ignore")

# ===========================================================================
# ULAZNA DATOTEKA I IZLAZNI FOLDER  ← mijenjaj ovdje prilikom testiranja
# (može se nadjačati i iz naredbenog retka: --input, --output)
# ===========================================================================
DATA_DIR   = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'data')

# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts1_novih_random_500_v3_PSO.csv")
# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts2_novih_random_500_v2_BO.csv")

INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts1_novih_random_500_v3_PSO_DA_binaran.csv")
# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts2_novih_random_500_v2_BO_DA_binaran.csv")

OUTPUT_DIR    = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'output', 'hybrid_2', 'ts1', 'v7')
OUTPUT_PREFIX = "summary"   # izlazi: summary_scores.csv, summary_report.txt, ...

# Kriterij odabira metode:
#   "icc"  → najviši CV ICC(2,1); pri izjednačenju niži CV RMSE
#   "rmse" → najniži CV RMSE;     pri izjednačenju viši CV ICC(2,1)
SELECTION_METRIC = "icc"

# DA-pod (metoda grid_2w_da_floor): DA ≥ DA_FLOOR_ABOVE → ocjena ≥ f (f se uči)
DA_FLOOR_ABOVE = 0.90  # (--da-floor-above)

# Ručni pregled – traže li se i označavaju sumnjiva rješenja (kriteriji A–H):
#   True  → pronađi i označi sumnjiva rješenja za ručni pregled
#           (stupci needs_manual_review/criteria_met, skupine "Automatski
#           ocijenjeno" / "Za ručni pregled" u summary tablici, crveni
#           trokuti na grafovima, ulovljena odstupanja u dijagnostici)
#   False → nemoj tražiti ni označavati sumnjiva rješenja; svi izračuni i
#           prikazi rade se nad svim rješenjima bez podjele
# Može se nadjačati iz naredbenog retka: --manual-review / --no-manual-review
MANUAL_REVIEW = False

# Podfolder (unutar OUTPUT_DIR) u koji idu izlazi kad je MANUAL_REVIEW = False,
# da ne pregaze izlaze pokretanja s ručnim pregledom. "" → isti folder.
NO_REVIEW_SUBDIR = "bez_rucnog_pregleda"
# ===========================================================================


# ---------------------------------------------------------------------------
# PRAGOVI KRITERIJA ZA RUČNI PREGLED (A–H, oznake kao u znanstvenom radu)
# Isti pragovi kao u prvoj hibridnoj metodi. Mijenjaju se SAMO OVDJE.
# Rješenja s DA = -1 ("nepoznato") ne ulaze u kriterije koji koriste DA
# (A, C, D, G).
# ---------------------------------------------------------------------------
MIN_CRITERIA   = 5      # Rješenje se označava ako zadovolji NAJMANJE ovoliko kriterija
                        #   1 = dovoljan je bilo koji kriterij
                        #   2 = barem dva različita kriterija, itd.

A_DA_SA_DIFF   = 0.50   # A: |DA − SA| > 0,50         (1.00 → isključen)
B_SA_LLM_DIFF  = 0.50   # B: |SA − LLM| > 0,50        (1.00 → isključen)
C_DA_LLM_DIFF  = 0.50   # C: |DA − LLM| > 0,50        (1.00 → isključen)
                        #    Apsolutna razlika: hvata oba smjera i ne-binarne DA.
D_DA_BELOW     = 0.20   # D: DA < 0,20                (0.00 → isključen)
E_SA_ABOVE     = 0.50   # E: SA > 0,50 i LLM < 0,30
E_LLM_BELOW    = 0.30   # E: prag za LLM              (0.00 → isključen)
F_CONF_BELOW   = 0.80   # F: LLM_confidence < 0,80    (0.00 → isključen)
G_SIGNAL_STD   = 0.30   # G: σ(DA, SA, LLM) > 0,30    (1.00 → isključen)
                        #    Populacijska std (ddof=0, dijeli se s N = 3) triju
                        #    ulaznih signala po rješenju; raspon 0 – 0,471.
                        #    Orijentacijski:
                        #      1/1/0,5 → 0,24;  1/0,8/0,3 → 0,29;  1/0,3/0,2 → 0,36;
                        #      0/0,5/1 → 0,41;  0/0,9/0,9 → 0,42;  0/1/1 → 0,47.
                        #    σ² = (|DA−SA|² + |SA−LLM|² + |DA−LLM|²) / 9
H_PRED_LOW     = 0.50   # H: 0,50 ≤ OOF predikcija odabrane metode ≤ 0,60 (donja granica)
H_PRED_HIGH    = 0.60   # H: gornja granica. Isključenje: H_PRED_LOW = 1.00, H_PRED_HIGH = 0.00
# Napomena: MIN_CRITERIA, B, F i G mogu se za pojedino pokretanje nadjačati
# iz naredbenog retka: --min-criteria, --sa-llm-threshold,
# --confidence-threshold, --signal-std-threshold.
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# DIJAGNOSTIKA – NIJE kriterij za ručni pregled
# Koristi ocjenu nastavnika, pa služi SAMO za naknadnu analizu. Ne utječe na
# needs_manual_review ni na ijednu metriku. Nadjačava se s --diag-threshold.
# ---------------------------------------------------------------------------
DIAG_ERROR_ABOVE = 0.30   # |predikcija − nastavnik| > 0,30 → "veliko odstupanje"
# ---------------------------------------------------------------------------


# ── Paired bootstrap razlike ICC(2,1): hibrid vs. pojedinačne metode ────────
# Svaki ICC(2,1) računa se prema ocjenama nastavnika. U svakom ponavljanju
# rješenja se izvlače s ponavljanjem (veličina uzorka = n), pri čemu svako
# rješenje zadržava ocjenu nastavnika i ocjene svih metoda, pa se oba ICC-a
# računaju na istim rješenjima. Razlika je pouzdana ako 95% percentilni
# interval razlika ne sadrži nulu. (Identično prvoj hibridnoj metodi.)
N_BOOT    = 10_000
BOOT_SEED = 42
BOOT_CI   = 95           # percentilni interval (%)
INDIVIDUAL_METHODS = ["DA_score", "SA_score", "LLM_score"]

# Stupci vezani uz ručni pregled u scores.csv (postoje samo kad je
# MANUAL_REVIEW = True; inače se preskaču jer nisu izračunati)
REVIEW_COLS = ["signal_std", "n_criteria", "criteria_met",
               "needs_manual_review", "manual_reason"]


# ---------------------------------------------------------------------------
TARGET   = "Teacher_score"
FEATURES = ["DA_score", "SA_score", "LLM_score", "LLM_confidence"]

FUSION_KEYS = ["equal", "conf_linear", "grid_2w", "grid_conf_alpha",
               "grid_2w_da_floor", "ols_linear"]

FUSION_LABELS = {
    "equal":            "Equal weights",
    "conf_linear":      "Confidence-based weights",
    "grid_2w":          "Grid-search weights",
    "grid_conf_alpha":  "Confidence-scaled adjustment",
    "grid_2w_da_floor": "Grid-search weights + DA floor",
    "ols_linear":       "OLS linear regression",
}

FUSION_COLORS = {
    "equal":            "#93c5fd",
    "conf_linear":      "#60a5fa",
    "grid_2w":          "#f59e0b",
    "grid_conf_alpha":  "#b45309",
    "grid_2w_da_floor": "#10b981",
    "ols_linear":       "#dc2626",
}

N_SPLITS = 30  # isti CV protokol kao u prvoj hibridnoj metodi, radi usporedivosti
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 1. UČITAVANJE (isti robusni parser kao u prvoj hibridnoj metodi)
# ---------------------------------------------------------------------------

def load_and_prepare(path: str) -> tuple:
    """Učitaj CSV, pretvori u float, imputiraj NaN. Vraća (df, has_confidence)."""
    if not os.path.isfile(path):
        sys.exit(f"[GREŠKA] Datoteka ne postoji na putanji koju Python vidi: '{path}' "
                 f"(apsolutno: '{os.path.abspath(path)}'). "
                 f"Provjeri radni direktorij iz kojeg pokrećeš skriptu.")

    attempts = []
    df = None
    for sep in (";", ",", "\t"):
        for dec in (",", "."):
            try:
                tmp = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
                tmp.columns = [str(c).strip() for c in tmp.columns]
                tmp = tmp.loc[:, ~tmp.columns.str.match(r"^Unnamed", na=False) |
                                  tmp.notna().any(axis=0)]
                tmp = tmp.dropna(axis=1, how="all")

                has_target = TARGET in tmp.columns
                attempts.append((sep, dec, list(tmp.columns), len(tmp), has_target))

                if has_target and len(tmp) >= 1:
                    df = tmp
                    break
            except Exception as e:
                attempts.append((sep, dec, f"ERROR: {e}", None, False))
                continue
        if df is not None:
            break

    if df is None:
        print(f"[GREŠKA] Ne mogu učitati '{path}' s valjanim stupcem '{TARGET}'.")
        print("[DEBUG] Pokušaji parsiranja (separator, decimalni znak, stupci/greška):")
        for sep, dec, cols_or_err, nrows, has_target in attempts:
            sep_label = {";": "';'", ",": "','", "\t": "'\\t'"}[sep]
            print(f"   sep={sep_label:>6s} dec='{dec}'  redaka={nrows}  "
                 f"Teacher_score_prisutan={has_target}  → {cols_or_err}")
        sys.exit(1)

    # Uskladi nazive stupaca s očekivanima neovisno o velikim/malim slovima,
    # razmacima (i nevidljivim, npr. iz Excela) i razlici "_" / " " / "-".
    def _norm(name):
        return "".join(ch for ch in str(name).lower() if ch.isalnum())
    lookup = {_norm(c): c for c in df.columns}
    renames = {}
    for want in FEATURES + [TARGET]:
        if want not in df.columns and _norm(want) in lookup:
            renames[lookup[_norm(want)]] = want
    if renames:
        print(f"[INFO] Preimenovani stupci prema očekivanim nazivima: {renames}")
        df = df.rename(columns=renames)

    required = ["DA_score", "SA_score", "LLM_score"]
    missing_required = [c for c in required if c not in df.columns]
    if missing_required:
        print(f"[DEBUG] Stupci pronađeni u datoteci: {[repr(c) for c in df.columns]}")
        sys.exit(f"[GREŠKA] Nedostaju obavezni stupci: {missing_required}")

    has_confidence = "LLM_confidence" in df.columns
    if not has_confidence:
        print("[UPOZORENJE] Stupac 'LLM_confidence' nije pronađen – metode koje "
              "ovise o pouzdanosti koristit će neutralnu vrijednost 0.5 umjesto njega.")
        FEATURES.remove("LLM_confidence")

    numeric_cols = required + (["LLM_confidence"] if has_confidence else []) + [TARGET]
    for col in numeric_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    n_nan = df["DA_score"].isna().sum()
    if n_nan:
        df["DA_score"] = df["DA_score"].fillna(-1)
        print(f"[INFO] DA_score: {n_nan} NaN → -1 (oznaka 'nepoznato')")

    for col in ["SA_score", "LLM_score"]:
        n_nan = df[col].isna().sum()
        if n_nan:
            med = df[col].median()
            df[col] = df[col].fillna(med)
            print(f"[INFO] {col}: {n_nan} NaN → median ({med:.3f})")

    if has_confidence:
        n_nan = df["LLM_confidence"].isna().sum()
        if n_nan:
            med = df["LLM_confidence"].median()
            df["LLM_confidence"] = df["LLM_confidence"].fillna(med)
            print(f"[INFO] LLM_confidence: {n_nan} NaN → median ({med:.3f})")
        if df["LLM_confidence"].max() > 1.5:
            df["LLM_confidence"] = df["LLM_confidence"] / 100.0
            print("[INFO] LLM_confidence: vrijednosti > 1 – pretvoreno iz 0–100 u 0–1")

    df[TARGET] = df[TARGET].fillna(df[TARGET].median())


    print(f"[INFO] Učitano {len(df)} redova.")
    return df, has_confidence


# ---------------------------------------------------------------------------
# 2. DETEKCIJA ZA RUČNI PREGLED (identično prvoj hibridnoj metodi, A–H)
# ---------------------------------------------------------------------------

def signal_std(df: pd.DataFrame) -> pd.Series:
    """
    Standardna devijacija triju ulaznih signala (DA, SA, LLM) po rješenju,
    za kriterij G. Populacijska std (ddof=0, dijeli se s N = 3); raspon 0 – 0,471.
    Za rješenja s DA = -1 ("nepoznato") vraća NaN (ne ulaze u G).
    """
    sig = df[["DA_score", "SA_score", "LLM_score"]]
    return sig.std(axis=1, ddof=0).where(df["DA_score"] != -1)


def flag_manual(df: pd.DataFrame,
                sa_llm_threshold: float = B_SA_LLM_DIFF,
                confidence_threshold: float = F_CONF_BELOW,
                signal_std_threshold: float = G_SIGNAL_STD,
                min_criteria: int = MIN_CRITERIA,
                pred_col: str = None) -> tuple:
    """
    Označi rješenja za ručni pregled nastavnika (kriteriji A–H, identično
    prvoj hibridnoj metodi). Rješenje se označava ako zadovolji NAJMANJE
    `min_criteria` kriterija.

    Vraća: (manual, reasons, n_criteria, criteria_met)

    pred_col – stupac s out-of-fold predikcijom odabrane metode (za H).

    Kriteriji:
      A) |DA − SA| > A_DA_SA_DIFF        → dinamička i statička analiza se ne slažu
      B) |SA − LLM| > B_SA_LLM_DIFF      → statička analiza i LLM se ne slažu
      C) |DA − LLM| > C_DA_LLM_DIFF      → dinamička analiza i LLM se ne slažu
      D) DA < D_DA_BELOW                 → rezultat upita se (gotovo) ne poklapa
                                            s očekivanim
      E) SA > E_SA_ABOVE i LLM < E_LLM_BELOW
                                         → izraženo SA–LLM neslaganje
      F) LLM_confidence < F_CONF_BELOW   → LLM sam nesiguran u ocjenu
      G) σ(DA, SA, LLM) > G_SIGNAL_STD   → tri ulazna signala se međusobno
                                            razilaze (populacijska std)
      H) H_PRED_LOW ≤ predikcija odabrane metode ≤ H_PRED_HIGH
                                         → "srednja" ocjena (OOF predikcija)

    DA = -1 ("nepoznato") ne ulazi u A, C, D ni G.
    """
    sa, llm, da = df["SA_score"], df["LLM_score"], df["DA_score"]
    da_known = da != -1

    da_sa_diff  = (da - sa).abs()
    sa_llm_diff = (sa - llm).abs()
    da_llm_diff = (da - llm).abs()

    flag_a = da_known & (da_sa_diff > A_DA_SA_DIFF)                 # A
    flag_b = sa_llm_diff > sa_llm_threshold                         # B
    flag_c = da_known & (da_llm_diff > C_DA_LLM_DIFF)               # C
    flag_d = da_known & (da < D_DA_BELOW)                           # D
    flag_e = (sa > E_SA_ABOVE) & (llm < E_LLM_BELOW)                # E

    if "LLM_confidence" in df.columns:
        flag_f = df["LLM_confidence"] < confidence_threshold        # F
    else:
        flag_f = pd.Series(False, index=df.index)

    sig_std = signal_std(df)                 # NaN za DA = -1 → usporedba daje False
    flag_g = sig_std > signal_std_threshold                         # G

    if pred_col and pred_col in df.columns:
        pred = df[pred_col]
        flag_h = (pred >= H_PRED_LOW) & (pred <= H_PRED_HIGH)       # H
    else:
        pred = None
        flag_h = pd.Series(False, index=df.index)

    def onoff(active: bool, text: str) -> str:
        return text if active else "isključen"

    print("[INFO] Kriteriji za ručni pregled u ovom pokretanju:")
    print(f"       A: {onoff(A_DA_SA_DIFF < 1.0, f'|DA − SA| > {A_DA_SA_DIFF:.2f}')}")
    print(f"       B: {onoff(sa_llm_threshold < 1.0, f'|SA − LLM| > {sa_llm_threshold:.2f}')}")
    print(f"       C: {onoff(C_DA_LLM_DIFF < 1.0, f'|DA − LLM| > {C_DA_LLM_DIFF:.2f}')}")
    print(f"       D: {onoff(D_DA_BELOW > 0.0, f'DA < {D_DA_BELOW:.2f}')}")
    print(f"       E: {onoff(E_LLM_BELOW > 0.0, f'SA > {E_SA_ABOVE:.2f} i LLM < {E_LLM_BELOW:.2f}')}")
    print(f"       F: {onoff(confidence_threshold > 0.0 and 'LLM_confidence' in df.columns, f'LLM_confidence < {confidence_threshold:.2f}')}")
    print(f"       G: {onoff(signal_std_threshold < 1.0, f'std(DA, SA, LLM) > {signal_std_threshold:.2f}')}")
    known = sig_std.dropna()
    if len(known):
        q = np.percentile(known, [50, 75, 90, 95])
        print(f"          raspodjela std(DA, SA, LLM) na {len(known)} rješenja s poznatim DA: "
              f"medijan {q[0]:.3f}, P75 {q[1]:.3f}, P90 {q[2]:.3f}, "
              f"P95 {q[3]:.3f}, max {known.max():.3f}")
    print(f"       H: {onoff(pred is not None and H_PRED_LOW <= H_PRED_HIGH, f'{H_PRED_LOW:.2f} ≤ predikcija odabrane metode ≤ {H_PRED_HIGH:.2f}')}")

    flags = {"A": flag_a, "B": flag_b, "C": flag_c, "D": flag_d,
             "E": flag_e, "F": flag_f, "G": flag_g, "H": flag_h}
    min_criteria = max(1, int(min_criteria))
    n_criteria = sum(f.astype(int) for f in flags.values())
    manual = n_criteria >= min_criteria
    print(f"       → označava se rješenje koje zadovolji najmanje "
          f"{min_criteria} kriterij(a)")

    reasons, criteria_met = [], []
    for i in range(len(df)):
        r = []
        if flag_a.iloc[i]: r.append(f"DA_SA_rasap({da_sa_diff.iloc[i]:.2f})")
        if flag_b.iloc[i]: r.append(f"SA_LLM_rasap({sa_llm_diff.iloc[i]:.2f})")
        if flag_c.iloc[i]: r.append(f"DA_LLM_rasap({da_llm_diff.iloc[i]:.2f})")
        if flag_d.iloc[i]: r.append(f"NizakDA({da.iloc[i]:.2f}<{D_DA_BELOW:.2f})")
        if flag_e.iloc[i]: r.append(f"SA>{E_SA_ABOVE:.2f}_LLM<{E_LLM_BELOW:.2f}")
        if flag_f.iloc[i]:
            conf_val = df["LLM_confidence"].iloc[i] if "LLM_confidence" in df.columns else 0
            r.append(f"NiskaPouzdanost({conf_val:.2f}<{confidence_threshold:.2f})")
        if flag_g.iloc[i]:
            r.append(f"Signal_rasap(std={sig_std.iloc[i]:.3f}>{signal_std_threshold:.3f})")
        if flag_h.iloc[i]:
            r.append(f"SrednjaPredikcija({pred.iloc[i]:.2f})")
        reasons.append("|".join(r) if manual.iloc[i] else "")
        criteria_met.append("".join(k for k, f in flags.items() if f.iloc[i]))

    n, N = int(manual.sum()), len(df)
    print(f"[INFO] Ručni pregled: {n}/{N} ({100*n/N:.1f}%) rješenja")

    print("       Po kriteriju (zadovoljava / od toga označeno):")
    for k, f in flags.items():
        print(f"         {k}: {int(f.sum()):4d} / {int((f & manual).sum()):4d}")

    print("       Koliko bi bilo označeno uz drugi MIN_CRITERIA (isti pragovi):")
    for k in range(1, int(n_criteria.max()) + 1 if n_criteria.max() > 0 else 2):
        nk = int((n_criteria >= k).sum())
        mark = "  ← trenutno" if k == min_criteria else ""
        print(f"         najmanje {k}: {nk:4d} ({100*nk/N:.1f}%){mark}")

    return manual, reasons, n_criteria, criteria_met


# ---------------------------------------------------------------------------
# 3. FUZIJSKE FORMULE — svaka je eksplicitna i objašnjiva u jednom retku
# ---------------------------------------------------------------------------

def floor_mask_for(da: np.ndarray) -> np.ndarray:
    """True gdje DA-pod vrijedi: DA ≥ DA_FLOOR_ABOVE."""
    return np.asarray(da, dtype=float) >= DA_FLOOR_ABOVE


def apply_da_floor(pred: np.ndarray, da: np.ndarray, floor: float) -> np.ndarray:
    """Ako je DA ≥ DA_FLOOR_ABOVE, ocjena je najmanje `floor`."""
    pred = np.array(pred, dtype=float).copy()
    m = floor_mask_for(da)
    pred[m] = np.maximum(pred[m], floor)
    return np.clip(pred, 0, 1)


def _conf(df: pd.DataFrame, has_confidence: bool) -> np.ndarray:
    return df["LLM_confidence"].values if has_confidence else np.full(len(df), 0.5)


def predict_equal(df: pd.DataFrame) -> np.ndarray:
    return np.clip((df["SA_score"].values + df["LLM_score"].values) / 2.0, 0, 1)


def predict_conf_linear(df: pd.DataFrame, has_confidence: bool) -> np.ndarray:
    conf = _conf(df, has_confidence)
    return np.clip(conf * df["LLM_score"].values + (1 - conf) * df["SA_score"].values, 0, 1)


def predict_grid_2w(df: pd.DataFrame, w_sa: float) -> np.ndarray:
    return np.clip(w_sa * df["SA_score"].values + (1.0 - w_sa) * df["LLM_score"].values, 0, 1)


W_GRID     = np.linspace(0, 1, 51)   # w_sa, korak 0,02
ALPHA_GRID = np.linspace(0, 2, 41)   # α, korak 0,05
FLOOR_GRID = np.linspace(0, 1, 21)   # f, korak 0,05


def fit_grid_2w(df_train: pd.DataFrame) -> float:
    """w_sa koji minimizira RMSE na trening skupu."""
    y = df_train[TARGET].values
    return float(min(W_GRID, key=lambda w: calc_rmse(y, predict_grid_2w(df_train, w))))


def predict_grid_conf_alpha(df: pd.DataFrame, alpha: float, has_confidence: bool) -> np.ndarray:
    conf = _conf(df, has_confidence)
    sa, llm = df["SA_score"].values, df["LLM_score"].values
    return np.clip(sa + alpha * conf * (llm - sa), 0, 1)


def fit_grid_conf_alpha(df_train: pd.DataFrame, has_confidence: bool) -> float:
    """α koji minimizira RMSE na trening skupu."""
    y = df_train[TARGET].values
    return float(min(ALPHA_GRID, key=lambda a: calc_rmse(
        y, predict_grid_conf_alpha(df_train, a, has_confidence))))


def predict_grid_2w_da_floor(df: pd.DataFrame, w_sa: float, floor: float) -> np.ndarray:
    return apply_da_floor(predict_grid_2w(df, w_sa), df["DA_score"].values, floor)


def fit_grid_2w_da_floor(df_train: pd.DataFrame) -> tuple:
    """(w_sa, f) koji zajedno minimiziraju RMSE na trening skupu."""
    y = df_train[TARGET].values
    best = (np.inf, 0.5, 0.0)
    for f in FLOOR_GRID:
        for w in W_GRID:
            r = calc_rmse(y, predict_grid_2w_da_floor(df_train, w, f))
            if r < best[0]:
                best = (r, float(w), float(f))
    return best[1], best[2]


def fit_ols(df_train: pd.DataFrame, feature_cols: list) -> LinearRegression:
    X = df_train[feature_cols].values
    y = df_train[TARGET].values
    model = LinearRegression()
    model.fit(X, y)
    return model


def predict_ols(df: pd.DataFrame, model: LinearRegression, feature_cols: list) -> np.ndarray:
    X = df[feature_cols].values
    return np.clip(model.predict(X), 0, 1)


# ---------------------------------------------------------------------------
# 4. METRIKE: RMSE + ICC(2,1)  (identično prvoj hibridnoj metodi)
# ---------------------------------------------------------------------------

def calc_rmse(y_true, y_pred) -> float:
    return float(np.sqrt(((np.array(y_true) - np.array(y_pred)) ** 2).mean()))

def calc_mae(y_true, y_pred) -> float:
    return float(np.mean(np.abs(np.array(y_true) - np.array(y_pred))))

def calc_mbe(y_true, y_pred) -> float:
    # Bias = predicted - teacher; negative values indicate underestimation.
    return float(np.mean(np.array(y_pred) - np.array(y_true)))


def calc_icc21(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """ICC(2,1) – two-way random, absolute agreement."""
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

    # 95% CI za ICC(2,1), apsolutno slaganje – F-distribucija
    # (McGraw & Wong, 1996, slučaj 2A), isto kao u radu (Section 3.3).
    alpha = 0.05
    with np.errstate(divide="ignore", invalid="ignore"):
        a_ = k * val / (n * (1 - val))
        b_ = 1 + k * val * (n - 1) / (n * (1 - val))
        v_ = (a_*MS_c + b_*MS_e)**2 / ((a_*MS_c)**2/(k-1) + (b_*MS_e)**2/((n-1)*(k-1)))
        f1 = stats.f.ppf(1-alpha/2, n-1, v_)
        f2 = stats.f.ppf(1-alpha/2, v_, n-1)
        ci_lo = n*(MS_r - f1*MS_e) / (f1*(k*MS_c + (k*n-k-n)*MS_e) + n*MS_r)
        ci_hi = n*(f2*MS_r - MS_e) / (k*MS_c + (k*n-k-n)*MS_e + n*f2*MS_r)
    ci_lo = float(np.clip(np.nan_to_num(ci_lo, nan=val), -1, 1))
    ci_hi = float(np.clip(np.nan_to_num(ci_hi, nan=val), -1, 1))

    return {"icc": round(float(np.clip(val,-1,1)), 6),
            "ci_lo": round(ci_lo, 4),
            "ci_hi": round(ci_hi, 4),
            "p": round(p, 6)}


def _icc21_point(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Brzi ICC(2,1) (two-way random, absolute agreement, single rater),
    ista formula kao calc_icc21, bez intervala – za bootstrap petlju."""
    M = np.column_stack([y_true, y_pred]).astype(float)
    n, k = M.shape
    gm = M.mean()
    msr = k * ((M.mean(1) - gm) ** 2).sum() / (n - 1)
    msc = n * ((M.mean(0) - gm) ** 2).sum() / (k - 1)
    mse = ((M - M.mean(1, keepdims=True) - M.mean(0, keepdims=True) + gm) ** 2).sum() \
        / ((n - 1) * (k - 1))
    den = msr + (k - 1) * mse + k * (msc - mse) / n
    return float((msr - mse) / den) if den > 0 else float("nan")


def bootstrap_icc_diff(df: pd.DataFrame, pred_col: str, model_label: str,
                       n_boot: int = N_BOOT, seed: int = BOOT_SEED,
                       ci: float = BOOT_CI) -> tuple:
    """
    Paired bootstrap razlike ICC(2,1)(hibrid, nastavnik) − ICC(2,1)(metoda, nastavnik)
    za svaku pojedinačnu metodu (DA, SA, LLM). Sve metode koriste ISTE
    bootstrap uzorke. Najbolja pojedinačna metoda = najviši ICC(2,1) na
    cijelom skupu.

    Vraća (DataFrame s rezultatima, retke za report).
    """
    methods = [m for m in INDIVIDUAL_METHODS if m in df.columns]
    t  = df[TARGET].to_numpy(float)
    hy = df[pred_col].to_numpy(float)
    P  = {m: df[m].to_numpy(float) for m in methods}
    n  = len(t)

    icc_h = _icc21_point(t, hy)
    icc_m = {m: _icc21_point(t, P[m]) for m in methods}
    best  = max(methods, key=lambda m: icc_m[m])

    rng   = np.random.default_rng(seed)
    diffs = {m: np.empty(n_boot) for m in methods}
    for b in range(n_boot):
        ix = rng.integers(0, n, n)
        tb = t[ix]
        ih = _icc21_point(tb, hy[ix])
        for m in methods:
            diffs[m][b] = ih - _icc21_point(tb, P[m][ix])

    lo_q, hi_q = (100 - ci) / 2, 100 - (100 - ci) / 2
    rows = []
    for m in methods:
        d = diffs[m][~np.isnan(diffs[m])]
        lo, hi = np.percentile(d, [lo_q, hi_q])
        rows.append({
            "Hibrid": model_label, "Metoda": m,
            "Najbolja_pojedinacna": m == best,
            "ICC_hibrid": round(icc_h, 4), "ICC_metoda": round(icc_m[m], 4),
            "Razlika_ICC": round(icc_h - icc_m[m], 4),
            f"CI{ci:g}_lo": round(float(lo), 4), f"CI{ci:g}_hi": round(float(hi), 4),
            "Pouzdana_razlika": bool(lo > 0 or hi < 0),
            "n": n, "n_boot": n_boot, "seed": seed,
        })
    res = pd.DataFrame(rows)

    lines = [
        "─" * 70,
        f" PAIRED BOOTSTRAP: RAZLIKA ICC(2,1) – {model_label} vs. pojedinačne metode",
        f" (oba ICC-a prema ocjenama nastavnika; {n_boot:,} ponavljanja, seed {seed},",
        f"  {ci:g}% percentilni interval; n = {n})",
        "─" * 70,
    ]
    for r in rows:
        mark = "  ← najbolja pojedinačna" if r["Najbolja_pojedinacna"] else ""
        rel = "pouzdana" if r["Pouzdana_razlika"] else "nije pouzdana"
        lines.append(
            f"  vs {r['Metoda']:<10s} ΔICC = {r['Razlika_ICC']:+.4f}  "
            f"[{r[f'CI{ci:g}_lo']:+.4f}, {r[f'CI{ci:g}_hi']:+.4f}]  → {rel}{mark}")
    lines.append("")
    return res, lines


def interpret_icc(v: float) -> str:
    if v < 0:    return "Poor (negative)"
    if v < 0.50: return "Poor"
    if v < 0.75: return "Moderate"
    if v < 0.90: return "Good"
    return "Excellent"


def metrics_row(skupina: str, model_key: str, yt, yp) -> dict:
    yt, yp = np.array(yt, dtype=float), np.array(yp, dtype=float)
    label = FUSION_LABELS.get(model_key, model_key)
    if len(yt) < 4:
        return {"Skupina": skupina, "Metoda": label,
                "n": len(yt), "RMSE": None, "RMSE_pp": None,
                "MAE_pp": None, "MBE_pp": None,
                "ICC_21": None, "ICC_21_CI": None, "ICC_21_p": None,
                "ICC_21_interpret": "premalo podataka"}
    r   = calc_rmse(yt, yp)
    icc = calc_icc21(yt, yp)
    return {
        "Skupina":          skupina,
        "Metoda":           label,
        "n":                len(yt),
        "RMSE":             round(r, 4),
        "RMSE_pp":          round(r * 100, 2),
        "MAE_pp":           round(calc_mae(yt, yp) * 100, 2),
        "MBE_pp":           round(calc_mbe(yt, yp) * 100, 2),
        "ICC_21":           icc["icc"],
        "ICC_21_CI":        f"[{icc['ci_lo']}, {icc['ci_hi']}]",
        "ICC_21_p":         icc["p"],
        "ICC_21_interpret": interpret_icc(icc["icc"]),
    }


# ---------------------------------------------------------------------------
# 5. ODABIR METODE (ICC kao glavni kriterij, RMSE pri izjednačenju)
# ---------------------------------------------------------------------------

def selection_label(metric: str = None) -> str:
    metric = (metric or SELECTION_METRIC).lower()
    return "CV ICC(2,1)" if metric == "icc" else "CV RMSE"


def select_best(keys: list, cv_metrics: dict, metric: str = None) -> str:
    """Odaberi najbolju metodu među `keys` po SELECTION_METRIC.
    "icc":  najviši CV ICC(2,1), pri izjednačenju niži CV RMSE.
    "rmse": najniži CV RMSE, pri izjednačenju viši CV ICC(2,1)."""
    metric = (metric or SELECTION_METRIC).lower()
    if metric == "icc":
        return min(keys, key=lambda k: (-cv_metrics[k]["ICC_21"]["icc"], cv_metrics[k]["RMSE"]))
    if metric == "rmse":
        return min(keys, key=lambda k: (cv_metrics[k]["RMSE"], -cv_metrics[k]["ICC_21"]["icc"]))
    sys.exit(f"[GREŠKA] SELECTION_METRIC mora biti 'icc' ili 'rmse', a ne '{metric}'.")


# ---------------------------------------------------------------------------
# 6. TRENIRANJE/EVALUACIJA SVIH PET FUZIJSKIH METODA
# ---------------------------------------------------------------------------

def train_fusion_methods(df: pd.DataFrame, has_confidence: bool) -> tuple:
    """
    Evaluira sve fuzijske metode pod identičnim 30-fold CV protokolom.

    Za svaku metodu generira OUT-OF-FOLD (OOF) predikciju za svako rješenje.
    Kod metoda s naučenim parametrima (grid-search i OLS), parametri se uče
    isključivo na trening dijelu svakog folda i zatim primjenjuju na test dio.

    Nakon CV-a metode s naučenim parametrima ponovno se fitaju na CIJELOM skupu.
    Time se dobivaju konačni parametri/formule. Te finalne predikcije se NE
    koriste za evaluacijske RMSE/MAE/MBE/ICC rezultate.

    Vraća:
      cv_metrics       – CV/OOF RMSE i ICC za svaku metodu
      cv_fold_rmse     – srednji RMSE preko 30 test foldova
      oof_predictions  – out-of-fold predikcije po rješenju i metodi
      final_params     – parametri naučeni na cijelom skupu, samo za finalnu formulu
      best_key         – odabrana metoda po SELECTION_METRIC
      ols_feature_cols – značajke korištene u OLS-u
    """
    cv = GroupKFold(n_splits=N_SPLITS) if GROUP_CV else KFold(n_splits=N_SPLITS, shuffle=True, random_state=42)
    ols_feature_cols = ["DA_score", "SA_score", "LLM_score"] + \
                       (["LLM_confidence"] if has_confidence else [])

    print(f"\n=== EVALUACIJA FUZIJSKIH METODA (CV={N_SPLITS}-fold, parametri se uče "
          f"isključivo na trening foldu) ===")

    fold_rmse = {k: [] for k in FUSION_KEYS}
    oof_predictions = {k: np.full(len(df), np.nan, dtype=float) for k in FUSION_KEYS}
    idx = np.arange(len(df))

    for fold_no, (train_idx, test_idx) in enumerate(cv.split(idx, groups=_groups(df)) if GROUP_CV else cv.split(idx), start=1):
        df_train, df_test = df.iloc[train_idx], df.iloc[test_idx]
        y_test = df_test[TARGET].values
        preds = {
            # bez naučenih parametara
            "equal":       predict_equal(df_test),
            "conf_linear": predict_conf_linear(df_test, has_confidence),
            # parametri se uče samo na trening foldu
            "grid_2w":     predict_grid_2w(df_test, fit_grid_2w(df_train)),
            "grid_conf_alpha": predict_grid_conf_alpha(
                df_test, fit_grid_conf_alpha(df_train, has_confidence), has_confidence),
            "grid_2w_da_floor": predict_grid_2w_da_floor(
                df_test, *fit_grid_2w_da_floor(df_train)),
            "ols_linear": predict_ols(
                df_test, fit_ols(df_train, ols_feature_cols), ols_feature_cols),
        }
        for key, pred in preds.items():
            fold_rmse[key].append(calc_rmse(y_test, pred))
            oof_predictions[key][test_idx] = pred

    cv_metrics = {}
    cv_fold_rmse = {}
    yt = df[TARGET].values
    for key in FUSION_KEYS:
        assert not np.isnan(oof_predictions[key]).any(), "Svako rješenje mora imati OOF predikciju"
        yp = oof_predictions[key]
        rmse = calc_rmse(yt, yp)
        icc = calc_icc21(yt, yp)
        cv_metrics[key] = {
            "RMSE": rmse,
            "RMSE_pp": rmse * 100,
            "MAE_pp": calc_mae(yt, yp) * 100,
            "MBE_pp": calc_mbe(yt, yp) * 100,
            "ICC_21": icc,
        }
        cv_fold_rmse[key] = float(np.mean(fold_rmse[key]))

        print(f"  {FUSION_LABELS[key]:<55s}  "
              f"OOF CV ICC(2,1) = {icc['icc']:.4f}, "
              f"RMSE = {rmse:.4f} ({rmse*100:.2f} pp)")

    best_key = select_best(FUSION_KEYS, cv_metrics)
    print(f"\n  ✓ Odabrana metoda ({selection_label()}): {FUSION_LABELS[best_key]}  "
          f"(ICC(2,1) = {cv_metrics[best_key]['ICC_21']['icc']:.4f}, "
          f"RMSE = {cv_metrics[best_key]['RMSE']:.4f})")

    other = "rmse" if SELECTION_METRIC == "icc" else "icc"
    other_key = select_best(FUSION_KEYS, cv_metrics, metric=other)
    if other_key != best_key:
        print(f"  [NAPOMENA] Po {selection_label(other)} najbolja bi bila "
              f"{FUSION_LABELS[other_key]} (ICC(2,1) = "
              f"{cv_metrics[other_key]['ICC_21']['icc']:.4f}, "
              f"RMSE = {cv_metrics[other_key]['RMSE']:.4f}). "
              f"Metoda se bira po {selection_label()}.")

    # ── Konačni parametri na CIJELOM skupu (samo za konačnu formulu) ────────
    final_params = {
        "equal": None,
        "conf_linear": None,
        "grid_2w": fit_grid_2w(df),
        "grid_conf_alpha": fit_grid_conf_alpha(df, has_confidence),
        "grid_2w_da_floor": fit_grid_2w_da_floor(df),
        "ols_linear": fit_ols(df, ols_feature_cols),
    }

    return (cv_metrics, cv_fold_rmse, oof_predictions, final_params,
            best_key, ols_feature_cols)


def formula_string(key: str, final_params: dict,
                   has_confidence: bool, ols_feature_cols: list) -> str:
    """Vrati čitljivu formulu svake metode za report."""
    conf_note = "" if has_confidence else " [confidence nedostupan → korištena neutralna vrijednost 0.5]"

    if key == "equal":
        return "final = 0.5·SA_score + 0.5·LLM_score"
    if key == "conf_linear":
        return f"final = LLM_confidence·LLM_score + (1-LLM_confidence)·SA_score{conf_note}"
    if key == "grid_2w":
        w_sa = final_params[key]
        return (f"final = {w_sa:.3f}·SA_score + {1-w_sa:.3f}·LLM_score "
                f"(w_sa naučen grid-searchem na punom skupu, korak 0.02)")
    if key == "grid_conf_alpha":
        alpha = final_params[key]
        return (f"final = SA_score + {alpha:.3f}·LLM_confidence·(LLM_score - SA_score) "
                f"(α naučen grid-searchem na punom skupu, raspon [0,2]){conf_note}")
    if key == "grid_2w_da_floor":
        w_sa, f = final_params[key]
        return (f"final = {w_sa:.3f}·SA_score + {1-w_sa:.3f}·LLM_score;  "
                f"AKO DA_score ≥ {DA_FLOOR_ABOVE:g} → final = max(final, {f:.2f}) "
                f"(w_sa i f naučeni zajedno grid-searchem na punom skupu)")
    if key == "ols_linear":
        model = final_params[key]
        terms = " + ".join(f"{coef:.4f}·{name}"
                           for coef, name in zip(model.coef_, ols_feature_cols))
        return f"final = {model.intercept_:.4f} + {terms}  (bez DA-veta – DA je već feature u regresiji)"
    return "(nepoznata formula)"


# ---------------------------------------------------------------------------
# 7. SUMMARY TABLICA
# ---------------------------------------------------------------------------

def review_enabled(df: pd.DataFrame) -> bool:
    """Je li u ovom pokretanju uključeno označavanje za ručni pregled."""
    return bool(df.attrs.get("manual_review", MANUAL_REVIEW))


def review_report_line(df: pd.DataFrame) -> str:
    """Redak o ručnom pregledu za report.txt."""
    if not review_enabled(df):
        return "  Ručni pregled: isključen (sumnjiva rješenja se ne traže ni ne označavaju)"
    return (f"  Ručni pregled: {int(df['needs_manual_review'].sum())}/{len(df)}"
            f"  (najmanje {df.attrs.get('min_criteria', MIN_CRITERIA)} "
            f"zadovoljenih kriterija A–H)")


def build_summary(df: pd.DataFrame, has_confidence: bool) -> pd.DataFrame:
    """Gradi evaluacijsku tablicu isključivo iz OUT-OF-FOLD (CV) predikcija."""
    rows = []
    pred_cols = {k: f"cv_{k}" for k in FUSION_KEYS}

    def add_all(skupina, mask):
        sub = df[mask]
        for key in FUSION_KEYS:
            rows.append(metrics_row(skupina, key, sub[TARGET], sub[pred_cols[key]]))

    add_all("CV – Sva rješenja", pd.Series(True, index=df.index))
    if review_enabled(df):
        add_all("CV – Automatski ocijenjeno", ~df["needs_manual_review"])
        add_all("CV – Za ručni pregled", df["needs_manual_review"])

    if has_confidence:
        add_all("CV – Visoka pouzdanost (≥0.75)", df["LLM_confidence"] >= 0.75)
        add_all("CV – Srednja pouzdanost (0.5–0.75)",
                (df["LLM_confidence"] >= 0.50) & (df["LLM_confidence"] < 0.75))
        add_all("CV – Niska pouzdanost (<0.50)", df["LLM_confidence"] < 0.50)

    if "tasksourceid" in df.columns:
        for tid in sorted(df["tasksourceid"].dropna().unique()):
            add_all(f"CV – Task {tid}", df["tasksourceid"] == tid)

    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 8. DIJAGNOSTIKA VELIKIH ODSTUPANJA (identično prvoj hibridnoj metodi)
# ---------------------------------------------------------------------------

def diagnostic_large_errors(df: pd.DataFrame, pred_col: str,
                            model_label: str, threshold: float) -> tuple:
    """
    DIJAGNOSTIKA (nije kriterij): usporedi OOF predikciju s ocjenom nastavnika
    i izdvoji "velika odstupanja" (|predikcija − nastavnik| > threshold).
    Koristi ocjenu nastavnika, pa se NE smije koristiti za označavanje ni za
    metrike – samo za naknadnu analizu.
    """
    err    = (df[pred_col] - df[TARGET]).round(4)
    large  = err.abs() > threshold
    N, n_large = len(df), int(large.sum())

    def pct(a, b):
        return f"{100 * a / b:.1f}%" if b else "–"

    lines = [
        "─" * 70,
        f" DIJAGNOSTIKA: VELIKA ODSTUPANJA OD NASTAVNIKA ({model_label})",
        f" |out-of-fold predikcija − {TARGET}| > {threshold:.2f}",
        " Koristi ocjenu nastavnika: služi samo za naknadnu analizu i NE utječe",
        (" na oznake za ručni pregled ni na metrike." if review_enabled(df)
         else " na metrike."),
        "─" * 70,
        f"  Velikih odstupanja:                 {n_large}/{N} ({pct(n_large, N)})",
    ]

    show = [c for c in ["tasksourceid", "idtograde"] if c in df.columns]
    show += [c for c in FEATURES if c in df.columns] + [TARGET, pred_col]
    tab = df.loc[large, show].copy()
    tab["pogreska"] = err[large]

    # Bez ručnog pregleda: samo popis velikih odstupanja, bez podjele na
    # označena/neoznačena rješenja.
    if not review_enabled(df):
        lines += ["", "  Po pragu odstupanja (broj rješenja):"]
        for t in sorted({0.20, 0.30, 0.40, 0.50, round(float(threshold), 4)}):
            lt = err.abs() > t
            mark = "  ← zadani prag" if abs(t - threshold) < 1e-9 else ""
            lines.append(f"    > {t:.2f}:  {int(lt.sum()):4d}{mark}")
        lines += ["", f"  Rješenja s velikim odstupanjem ({len(tab)}):"]
        tab = tab.reindex(tab["pogreska"].abs().sort_values(ascending=False).index)
        if len(tab):
            lines += ["    " + ln for ln in tab.round(3).to_string(index=False).splitlines()]
        else:
            lines.append("    (nema)")
        lines.append("")
        return err, large, lines

    manual = df["needs_manual_review"].astype(bool)
    n_man = int(manual.sum())
    n_caught = int((large & manual).sum())
    if n_large:
        lines += [
            f"  Od toga označeno za ručni pregled:  {n_caught}/{n_large} ({pct(n_caught, n_large)})",
            f"  Neoznačeno (prošlo automatski):     {n_large - n_caught}/{n_large}",
        ]
    lines += [
        f"  Udio velikih odstupanja među označenima:    {n_caught}/{n_man} ({pct(n_caught, n_man)})",
        f"  Udio velikih odstupanja među neoznačenima:  "
        f"{n_large - n_caught}/{N - n_man} ({pct(n_large - n_caught, N - n_man)})",
        "",
        "  Po pragu odstupanja (ukupno / označeno za ručni pregled):",
    ]
    for t in sorted({0.20, 0.30, 0.40, 0.50, round(float(threshold), 4)}):
        lt = err.abs() > t
        mark = "  ← zadani prag" if abs(t - threshold) < 1e-9 else ""
        lines.append(f"    > {t:.2f}:  {int(lt.sum()):4d} / {int((lt & manual).sum()):4d}{mark}")
    lines.append("")

    if "criteria_met" in df.columns:
        tab["kriteriji"] = df.loc[large, "criteria_met"].replace("", "–")
    tab = tab.reindex(tab["pogreska"].abs().sort_values(ascending=False).index)

    for title, part in (
        ("NEOZNAČENA rješenja s velikim odstupanjem", tab[~manual[tab.index]]),
        ("OZNAČENA rješenja s velikim odstupanjem",   tab[manual[tab.index]]),
    ):
        lines.append(f"  {title} ({len(part)}):")
        if len(part):
            txt = part.round(3).to_string(index=False)
            lines += ["    " + ln for ln in txt.splitlines()]
        else:
            lines.append("    (nema)")
        lines.append("")
    return err, large, lines


# ---------------------------------------------------------------------------
# 9. VIZUALIZACIJA
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Zajednički elementi slika (usklađeno s radom: ocjene u %, pogreške i RMSE u pp,
# oznake panela (a)–(d) ispod svakog panela)
# ---------------------------------------------------------------------------
FS = 1.2
TITLE_FS, LABEL_FS, TICK_FS = 12 * FS, 10 * FS, 10 * FS
DENSE_TICK_FS, LEGEND_FS, SMALL_LEGEND_FS, BARTXT_FS = 7 * FS, 8 * FS, 7 * FS, 7 * FS
PANEL_LABEL_FS = LABEL_FS   # ista visina kao naslovi osi, bold
MINUS = "\u2212"


def add_panel_labels(fig, axes, pad=0.012):
    """(a), (b), ... centrirano ispod svakog panela, ispod oznaka x-osi."""
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    inv = fig.transFigure.inverted()
    for ax, letter in zip(axes, "abcdefgh"):
        bb = ax.get_tightbbox(renderer)
        y0 = inv.transform((bb.x0, bb.y0))[1]
        pos = ax.get_position()
        fig.text((pos.x0 + pos.x1) / 2, y0 - pad, f"({letter})", ha="center",
                 va="top", fontsize=PANEL_LABEL_FS, fontweight="bold")


def scatter_panel(ax, df, manual, pred_col, title, ylabel):
    """manual = None \u2192 bez ozna\u010davanja za ru\u010dni pregled (sva rje\u0161enja jednako)."""
    rng = np.random.RandomState(42)
    jit = lambda a: a + rng.uniform(-1.2, 1.2, len(a))
    t, p = df[TARGET].values * 100, df[pred_col].values * 100
    ax.fill_between([0, 100], [-20, 80], [20, 120], alpha=0.07, color="green",
                    label="\u00b120 pp")
    ax.plot([0, 100], [0, 100], "k--", lw=1, alpha=0.4)
    if manual is None:
        ax.scatter(jit(t), jit(p), alpha=0.55, color="#2563eb", s=45,
                   label=f"Submissions (n = {len(t)})")
    else:
        m = manual.values
        ax.scatter(jit(t[~m]), jit(p[~m]), alpha=0.55, color="#2563eb", s=45,
                   label=f"Automatically scored ({100 * (~m).mean():.1f}%)")
        ax.scatter(jit(t[m]), jit(p[m]), alpha=0.80, color="#dc2626", marker="^", s=65,
                   label=f"Referred to manual review ({100 * m.mean():.1f}%)")
    ax.set_xlim(-5, 105); ax.set_ylim(-5, 105)
    ax.set_xlabel("Teacher score (%)", fontsize=LABEL_FS)
    ax.set_ylabel(ylabel, fontsize=LABEL_FS)
    ax.set_title(title, fontsize=TITLE_FS)
    ax.tick_params(axis="both", labelsize=TICK_FS)
    ax.legend(fontsize=LEGEND_FS, loc="upper left"); ax.grid(True, alpha=0.3)


def error_panel(ax, df, manual, pred_col, title, xlabel):
    """manual = None → jedan histogram svih rješenja."""
    err = (df[pred_col] - df[TARGET]) * 100
    if manual is None:
        ax.hist(err, bins=20, color="#2563eb", alpha=0.7, edgecolor="white",
                label="Submissions")
    else:
        m = manual.values
        ax.hist(err[~m], bins=20, color="#2563eb", alpha=0.7, edgecolor="white",
                label="Automatically scored")
        ax.hist(err[m], bins=10, color="#dc2626", alpha=0.8, edgecolor="white",
                label="Referred to manual review")
    ax.axvline(0, color="black", lw=1.5, ls="--")
    ax.axvline(err.mean(), color="orange", lw=1.5,
               label=f"Mean = {err.mean():.2f} pp".replace("-", MINUS))
    ax.set_xlabel(xlabel, fontsize=LABEL_FS)
    ax.set_ylabel("Number of submissions", fontsize=LABEL_FS)
    ax.set_title(title, fontsize=TITLE_FS)
    ax.tick_params(axis="both", labelsize=TICK_FS)
    ax.legend(fontsize=LEGEND_FS); ax.grid(True, alpha=0.3)


def rmse_panel(ax, labels, rmse_01, colors, bold, title, rotation):
    vals = [v * 100 for v in rmse_01]
    bars = ax.bar(range(len(vals)), vals, color=colors, edgecolor="white")
    ax.set_xticks(range(len(vals)))
    ax.set_xticklabels(labels, rotation=rotation, ha="right", fontsize=DENSE_TICK_FS)
    ax.tick_params(axis="y", labelsize=TICK_FS)
    ax.set_ylabel("RMSE (pp)", fontsize=LABEL_FS)
    ax.set_title(title, fontsize=TITLE_FS)
    ax.grid(True, alpha=0.3, axis="y")
    ax.set_ylim(0, max(vals) * 1.12)
    for b, v, bd in zip(bars, vals, bold):
        ax.text(b.get_x() + b.get_width() / 2, v + max(vals) * 0.01, f"{v:.2f}",
                ha="center", va="bottom", fontsize=BARTXT_FS,
                fontweight="bold" if bd else "normal")


def fmt3(v):
    """Zaokruživanje na 3 decimale "half up" (0.7975 → 0.798), kao u tablicama."""
    from decimal import Decimal, ROUND_HALF_UP
    return str(Decimal(str(v)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP))


def icc_panel(ax, labels, icc_vals, colors, bold, title, rotation):
    bars = ax.bar(range(len(icc_vals)), icc_vals, color=colors, edgecolor="white")
    ax.axhline(0.90, color="green",  ls="--", lw=1.2, label="Excellent (0.90)")
    ax.axhline(0.75, color="orange", ls="--", lw=1.2, label="Good (0.75)")
    ax.axhline(0.50, color="red",    ls="--", lw=1.2, label="Moderate (0.50)")
    ax.set_xticks(range(len(icc_vals)))
    ax.set_xticklabels(labels, rotation=rotation, ha="right", fontsize=DENSE_TICK_FS)
    ax.tick_params(axis="y", labelsize=TICK_FS)
    ax.set_ylim(min(0, min(icc_vals) - 0.05), 1.25)
    ax.set_ylabel("ICC(2,1)", fontsize=LABEL_FS)
    ax.set_title(title, fontsize=TITLE_FS)
    ax.legend(fontsize=SMALL_LEGEND_FS, loc="upper center", ncol=3, framealpha=1)
    ax.grid(True, alpha=0.3, axis="y")
    for b, v, bd in zip(bars, icc_vals, bold):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.01 if v >= 0 else v - 0.03,
                fmt3(v), ha="center", va="bottom" if v >= 0 else "top",
                fontsize=BARTXT_FS, fontweight="bold" if bd else "normal", zorder=3,
                bbox=dict(facecolor="white", edgecolor="none", alpha=0.85, pad=1))


def plot_results(df: pd.DataFrame, summary: pd.DataFrame,
                 cv_metrics: dict, best_key: str, output_path: str):
    """
    Slika (a)–(d), sve iz out-of-fold (OOF) predikcija:
      (a) OOF ocjena odabrane varijante vs. ocjena nastavnika
      (b) distribucija OOF pogreške odabrane varijante
      (c) RMSE i (d) ICC(2,1) svih šest varijanti fuzije
    """
    manual = df["needs_manual_review"].astype(bool) if review_enabled(df) else None
    best_col = f"cv_{best_key}"
    name = FUSION_LABELS[best_key]

    fig = plt.figure(figsize=(16, 12.5))
    gs = gridspec.GridSpec(2, 2, figure=fig, hspace=0.40, wspace=0.30)
    ax1, ax2 = fig.add_subplot(gs[0, 0]), fig.add_subplot(gs[0, 1])
    ax3, ax4 = fig.add_subplot(gs[1, 0]), fig.add_subplot(gs[1, 1])

    scatter_panel(ax1, df, manual, best_col, f"Out-of-fold score vs. teacher \u2014\n{name}",
                  "Hybrid score, out-of-fold (%)")
    error_panel(ax2, df, manual, best_col, f"Out-of-fold error \u2014\n{name}",
                "Out-of-fold error (hybrid \u2212 teacher, pp)")

    labels = [FUSION_LABELS[k] for k in FUSION_KEYS]
    colors = [FUSION_COLORS[k] for k in FUSION_KEYS]
    bold = [k == best_key for k in FUSION_KEYS]
    rmse_panel(ax3, labels, [cv_metrics[k]["RMSE"] for k in FUSION_KEYS], colors, bold,
               "RMSE \u2014 fusion variants", 30)
    icc_panel(ax4, labels, [cv_metrics[k]["ICC_21"]["icc"] for k in FUSION_KEYS], colors, bold,
              "ICC(2,1) \u2014 fusion variants", 30)

    add_panel_labels(fig, [ax1, ax2, ax3, ax4])
    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Graf spremljen: {output_path}")
    plt.close()


# ---------------------------------------------------------------------------
# MAIN
# ---------------------------------------------------------------------------

def parse_args():
    p = argparse.ArgumentParser(description="Rule-Based / Weighted Fusion – transparentna kombinacija DA/SA/LLM ocjena")
    p.add_argument("--input", required=False, default=INPUT_FILE,
                   help="Ulazni CSV (zadano: INPUT_FILE na vrhu skripte).")
    p.add_argument("--output", required=False,
                   default=os.path.join(OUTPUT_DIR, OUTPUT_PREFIX),
                   help="Prefiks izlaznih datoteka (zadano: OUTPUT_DIR/OUTPUT_PREFIX "
                        "na vrhu skripte).")
    p.add_argument("--min-criteria", type=int, default=MIN_CRITERIA,
                   help="Najmanji broj zadovoljenih kriterija A–H da se rješenje "
                        "označi za ručni pregled (zadano: MIN_CRITERIA).")
    p.add_argument("--sa-llm-threshold", "--manual-threshold", dest="sa_llm_threshold",
                   type=float, default=B_SA_LLM_DIFF,
                   help="Kriterij B: |SA − LLM| > prag (zadano: B_SA_LLM_DIFF).")
    p.add_argument("--confidence-threshold", type=float, default=F_CONF_BELOW,
                   help="Kriterij F: LLM_confidence < prag (zadano: F_CONF_BELOW).")
    p.add_argument("--signal-std-threshold", type=float, default=G_SIGNAL_STD,
                   help="Kriterij G: σ(DA, SA, LLM) > prag (zadano: G_SIGNAL_STD).")
    p.add_argument("--diag-threshold", type=float, default=DIAG_ERROR_ABOVE,
                   help="Dijagnostika (nije kriterij): prag za 'veliko odstupanje' "
                        "|predikcija − nastavnik| (zadano: DIAG_ERROR_ABOVE).")
    p.add_argument("--da-floor-above", type=float, default=DA_FLOOR_ABOVE,
                   help="DA-pod vrijedi kad je DA_score ≥ prag (zadano: DA_FLOOR_ABOVE)")
    p.add_argument("--manual-review", dest="manual_review",
                   action=argparse.BooleanOptionalAction, default=MANUAL_REVIEW,
                   help="Traži i označi sumnjiva rješenja za ručni pregled "
                        "(--manual-review) ili ne (--no-manual-review). "
                        "Zadano: MANUAL_REVIEW na vrhu skripte.")
    p.add_argument("--n-boot", type=int, default=N_BOOT,
                   help=f"Broj bootstrap ponavljanja za razliku ICC(2,1) "
                        f"(zadano {N_BOOT}; seed {BOOT_SEED}).")
    p.add_argument("--no-plot", action="store_true")
    p.add_argument("--group-cv", action="store_true",
                   help="Analiza osjetljivosti: GroupKFold po zadatku (idtask) umjesto KFold po rješenjima.")
    return p.parse_args()


def main():
    global DA_FLOOR_ABOVE
    args = parse_args()
    global GROUP_CV
    GROUP_CV = args.group_cv
    if GROUP_CV:
        print('[GROUP-CV] GroupKFold po zadatku (idtask) umjesto KFold po rješenjima')
    DA_FLOOR_ABOVE = float(args.da_floor_above)
    if not args.manual_review and NO_REVIEW_SUBDIR:
        out_dir, out_name = os.path.split(args.output)
        args.output = os.path.join(out_dir, NO_REVIEW_SUBDIR, out_name)
    os.makedirs(os.path.dirname(args.output) or ".", exist_ok=True)

    print("=" * 70)
    print(" RULE-BASED / WEIGHTED FUSION – transparentna kombinacija ocjena")
    print(f" Ručni pregled: {'UKLJUČEN – traže se i označavaju sumnjiva rješenja' if args.manual_review else 'ISKLJUČEN – sumnjiva rješenja se ne traže ni ne označavaju'}")
    print("=" * 70)

    df, has_confidence = load_and_prepare(args.input)
    df.attrs["manual_review"] = bool(args.manual_review)
    n_floor = int(floor_mask_for(df["DA_score"].values).sum())
    print(f"[INFO] DA-pod:  DA_score ≥ {DA_FLOOR_ABOVE:g} → ocjena ≥ f (naučen); "
          f"vrijedi za {n_floor}/{len(df)} rješenja")

    (cv_metrics, cv_fold_rmse, oof_predictions, final_params,
     best_key, ols_feature_cols) = train_fusion_methods(
        df, has_confidence)

    # ── OUT-OF-FOLD predikcije: jedine predikcije koje se koriste za evaluaciju ──
    for key in FUSION_KEYS:
        df[f"cv_{key}"] = oof_predictions[key]
    df["oof_score"] = df[f"cv_{best_key}"]

    # ── Konačne predikcije: parametri ponovno naučeni na CIJELOM skupu ──
    # Služe za konačnu implementaciju/formulu, a NE za RMSE/ICC.
    fp = final_params
    df["final_equal"]            = predict_equal(df)
    df["final_conf_linear"]      = predict_conf_linear(df, has_confidence)
    df["final_grid_2w"]          = predict_grid_2w(df, fp["grid_2w"])
    df["final_grid_conf_alpha"]  = predict_grid_conf_alpha(df, fp["grid_conf_alpha"], has_confidence)
    df["final_grid_2w_da_floor"] = predict_grid_2w_da_floor(df, *fp["grid_2w_da_floor"])
    df["final_ols_linear"]       = predict_ols(df, fp["ols_linear"], ols_feature_cols)
    df["final_score"] = df[f"final_{best_key}"]

    # flag_manual() ide TEK SAD jer kriterij H treba OOF predikciju odabrane
    # metode (ista logika kao u prvoj hibridnoj metodi).
    if args.manual_review:
        manual_flag, reasons, n_criteria, criteria_met = flag_manual(
            df,
            sa_llm_threshold=args.sa_llm_threshold,
            confidence_threshold=args.confidence_threshold,
            signal_std_threshold=args.signal_std_threshold,
            min_criteria=args.min_criteria,
            pred_col="oof_score")
        df.attrs["min_criteria"]  = max(1, int(args.min_criteria))
        df["signal_std"]          = signal_std(df).round(4)
        df["n_criteria"]          = n_criteria
        df["criteria_met"]        = criteria_met
        df["needs_manual_review"] = manual_flag
        df["manual_reason"]       = reasons
    else:
        # Kriteriji A–H se ne računaju; nijedno rješenje nije označeno.
        print("[INFO] Ručni pregled isključen – kriteriji A–H se ne računaju.")

    # Summary evaluira ISKLJUČIVO OOF/CV predikcije.
    summary = build_summary(df, has_confidence)

    # Dijagnostika za odabranu metodu (ne utječe na oznake ni metrike).
    diag_err, diag_large, diag_lines = diagnostic_large_errors(
        df, "oof_score", FUSION_LABELS[best_key], args.diag_threshold)
    df["oof_error"]   = diag_err
    df["large_error"] = diag_large

    print(f"\n=== PAIRED BOOTSTRAP ICC(2,1) ({args.n_boot:,} ponavljanja) ===")
    boot_df, boot_lines = bootstrap_icc_diff(
        df, "oof_score", FUSION_LABELS[best_key], n_boot=args.n_boot)

    print("\n=== SUMMARY TABLICA ===\n")
    print(summary.to_string(index=False))

    id_cols   = [c for c in ["tasksourceid", "idtograde"] if c in df.columns]
    conf_col  = ["LLM_confidence"] if has_confidence else []
    base_cols = ["DA_score", "SA_score", "LLM_score"] + conf_col
    cv_out    = [f"cv_{k}" for k in FUSION_KEYS] + ["oof_score"]
    pred_out  = cv_out + [f"final_{k}" for k in FUSION_KEYS] + ["final_score"]
    score_cols = (id_cols + base_cols + [TARGET] + pred_out
                  + REVIEW_COLS
                  + ["oof_error", "large_error"])
    score_cols = list(dict.fromkeys(c for c in score_cols if c in df.columns))

    scores_path  = f"{args.output}_scores.csv"
    summary_path = f"{args.output}_summary.csv"
    boot_path    = f"{args.output}_bootstrap.csv"
    df[score_cols].to_csv(scores_path,  sep=";", decimal=",", index=False)
    summary.to_csv(summary_path, sep=";", decimal=",", index=False)
    boot_df.to_csv(boot_path, sep=";", decimal=",", index=False)
    print(f"\n[INFO] Scores    → {scores_path}")
    print(f"[INFO] Summary   → {summary_path}")
    print(f"[INFO] Bootstrap → {boot_path}")

    if not args.no_plot:
        plot_path = f"{args.output}_plot.svg"
        plot_results(df, summary, cv_metrics, best_key, plot_path)

    # ── Report: CV/OOF metrike + konačne formule ───────────────────────────
    report_lines = [
        "=" * 70,
        " SAŽETAK – RULE-BASED / WEIGHTED FUSION",
        f" (OOF CV ICC(2,1) i RMSE iz istih out-of-fold predikcija, {N_SPLITS}-fold CV)",
        f" Metoda odabrana po: {selection_label()}",
        "=" * 70,
        f"  DA-pod:  DA_score ≥ {DA_FLOOR_ABOVE:g} → ocjena ≥ f (f naučen)"
        f"  (vrijedi za {int(floor_mask_for(df['DA_score'].values).sum())}/{len(df)} rješenja)",
        f"  Evaluacija: {N_SPLITS}-fold shuffled CV, random_state=42",
        "  Evaluacijske metrike (ICC(2,1), RMSE, MAE, MBE): OUT-OF-FOLD predikcije",
        "  Full-dataset fit: samo za konačne parametre/formule; nije evaluiran",
        "",
    ]
    for key in FUSION_KEYS:
        row = summary[(summary["Skupina"] == "CV – Sva rješenja") &
                      (summary["Metoda"] == FUSION_LABELS[key])]
        star = f" ★ ODABRANA PO {selection_label()}" if key == best_key else ""
        formula = formula_string(key, final_params,
                                 has_confidence, ols_feature_cols)
        if len(row):
            r = row.iloc[0]
            report_lines.append(
                f"  {FUSION_LABELS[key]:<55s}{star}\n"
                f"    Final formula: {formula}\n"
                f"    OOF CV ICC:    {r['ICC_21']}  {r['ICC_21_CI']}  → {r['ICC_21_interpret']}\n"
                f"    OOF CV RMSE:   {r['RMSE']:.4f}  ({r['RMSE_pp']:.2f} pp)\n"
                f"    OOF CV MAE:    {r['MAE_pp']:.2f} pp\n"
                f"    OOF CV MBE:    {r['MBE_pp']:.2f} pp\n"
                f"    Mean fold RMSE:{cv_fold_rmse[key]:.4f}  ({cv_fold_rmse[key]*100:.2f} pp)\n"
            )

    report_lines += [review_report_line(df), ""]

    if has_confidence:
        conf_rows = summary[
            summary["Skupina"].str.startswith("CV – Visoka pouzdanost") |
            summary["Skupina"].str.startswith("CV – Srednja pouzdanost") |
            summary["Skupina"].str.startswith("CV – Niska pouzdanost")
        ]
        conf_rows = conf_rows[conf_rows["Metoda"] == FUSION_LABELS[best_key]]
        report_lines += [
            "─" * 70,
            f" OOF CV REZULTATI PO RAZINI POUZDANOSTI ({FUSION_LABELS[best_key]})",
            "─" * 70,
        ]
        for _, r in conf_rows.iterrows():
            if r["ICC_21"] is not None:
                report_lines.append(
                    f"  {r['Skupina']:<40s}  n={r['n']}  "
                    f"ICC={r['ICC_21']}  RMSE={r['RMSE']}"
                )
        report_lines.append("")

    report_lines += boot_lines
    report_lines += diag_lines

    report_lines += [
        "=" * 70,
        " OOF CV SUMMARY TABLICA",
        "=" * 70,
        summary.to_string(index=False),
    ]

    report = "\n".join(report_lines)
    print("\n" + report)

    report_path = f"{args.output}_report.txt"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print(f"\n[INFO] Report  → {report_path}")


if __name__ == "__main__":
    main()