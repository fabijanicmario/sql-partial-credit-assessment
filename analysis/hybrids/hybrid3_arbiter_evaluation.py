"""
llm_as_hybrid_summary.py
=========================
Analiza i vizualizacija TREĆE hibridne metode kombiniranja automatskih ocjena
SQL rješenja (DA, SA, LLM) u finalnu ocjenu — LLM-AS-ARBITER pristup, za
razliku od:
  (1) ML ansambla (prva hibridna metoda),
  (2) transparentne pravilima/formulom vođene fuzije (druga hibridna metoda).

Ova metoda ne uči/evaluira više kandidatskih formula — LLM (pozvan putem
final_decision_llm.js) već je proizveo JEDNU finalnu ocjenu (`finalpercentage`)
po rješenju, uz tekstualno obrazloženje (`decisionbasis`) na kojoj se
metodi/kombinaciji metoda najviše oslonio. Budući da se ništa ne uči iz ocjena
nastavnika, unakrsna validacija nije potrebna: finalna ocjena je izravno
out-of-sample (uz uvjet da prompt arbitra ne sadrži ocjenu nastavnika).

Ova skripta:
  - uspoređuje `finalpercentage` (LLM arbitar) s tri pojedinačna ulazna
    signala (DA, SA, prijašnja LLM ocjena) kao baseline,
  - raščlanjuje točnost PO KATEGORIJI `decisionbasis` (slobodan tekst iz
    kojeg se automatski izvlači pojednostavljena kategorija),
  - koristi ISTI RMSE / ICC(2,1) protokol, ISTE kriterije A–H i ISTO pravilo
    za ručni pregled kao prva i druga hibridna metoda (kriterij H koristi
    finalnu ocjenu arbitra),
  - daje istu dijagnostiku velikih odstupanja od ocjene nastavnika,
  - računa paired bootstrap razliku ICC(2,1) arbitra prema DA, SA i LLM
    (oba ICC-a prema nastavniku; N_BOOT ponavljanja, seed BOOT_SEED, 95%
    percentilni interval), identično prvoj i drugoj hibridnoj metodi.

Ručni pregled (kriteriji A–H) računa se samo ako je MANUAL_REVIEW = True
(ili --manual-review); inače se sumnjiva rješenja ne traže ni ne označavaju,
a izlazi idu u podfolder NO_REVIEW_SUBDIR.

Izlaz:
  <o>_scores.csv   – po-rješenje: ulazni signali + finalpercentage +
                      decisionbasis (+kategorija) + kriteriji + flag + pogreška
  <o>_summary.csv  – RMSE i ICC(2,1) po skupinama
  <o>_bootstrap.csv – paired bootstrap razlike ICC(2,1) arbitra prema DA, SA i LLM
  <o>_report.txt   – tekstualni sažetak (uključuje bootstrap i dijagnostiku)
  <o>_plot.svg     – vizualizacija (4 panela, vidi plot_results)

Zahtjevi:
  pip install pandas scipy matplotlib

Upotreba:
  python llm_as_hybrid_summary.py --input data.csv --output rezultati/summary
"""

import sys
import os
import re
import warnings
import argparse
import numpy as np
import pandas as pd
from scipy import stats
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec

warnings.filterwarnings("ignore")

# ===========================================================================
# ULAZNA DATOTEKA I IZLAZNI FOLDER  ← mijenjaj ovdje prilikom testiranja
# (može se nadjačati i iz naredbenog retka: --input, --output)
# ===========================================================================
# Ulaz je IZLAZ ARBITRA (hybrid_3_final_decision_llm.js), a ne ulaz za arbitra:
# sadrži sve stupce iz ulazne tablice (tasksourceid, idtask, idtograde, idgraded,
# Teacher_score, DA_score, SA_score, LLM_score, LLM_confidence) + finalpercentage,
# decisionbasis i ostale stupce arbitra.
DATA_DIR   = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'output', 'hybrid_3', 'v4_DA_binaran')   # izlaz arbitra (novo pokretanje)

INSTITUTION = "ABU"   # "FER" ili "ABU"

# INPUT_FILE = os.path.join(DATA_DIR, f"Hybrid_3_final_decision_{INSTITUTION}.csv")
INPUT_FILE = os.path.join(DATA_DIR, f"Hybrid_3_final_decision_{INSTITUTION}_DA_binaran.csv")


OUTPUT_DIR    = os.path.join(os.path.join(os.environ.get("SPC_WORKDIR", "."), 'output', 'hybrid_3', 'v4_DA_binaran', 'v7'),
                             INSTITUTION)
OUTPUT_PREFIX = "summary"   # izlazi: summary_scores.csv, summary_report.txt, ...

# Korekcija skale finalne ocjene LLM arbitra: vrijednosti > ovog praga
# tretiraju se kao skala 0–100 i dijele sa 100 (arbitar povremeno miješa skale)
FINAL_RESCALE_ABOVE = 1.5

# Ručni pregled – traže li se i označavaju sumnjiva rješenja (kriteriji A–H):
#   True  → pronađi i označi sumnjiva rješenja za ručni pregled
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
# Isti pragovi kao u prvoj i drugoj hibridnoj metodi. Mijenjaju se SAMO OVDJE.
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
                        #    σ² = (|DA−SA|² + |SA−LLM|² + |DA−LLM|²) / 9
H_PRED_LOW     = 0.50   # H: 0,50 ≤ finalna ocjena arbitra ≤ 0,60 (donja granica)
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


# ── Paired bootstrap razlike ICC(2,1): arbitar vs. pojedinačne metode ───────
# Svaki ICC(2,1) računa se prema ocjenama nastavnika. U svakom ponavljanju
# rješenja se izvlače s ponavljanjem (veličina uzorka = n), pri čemu svako
# rješenje zadržava ocjenu nastavnika i ocjene svih metoda, pa se oba ICC-a
# računaju na istim rješenjima. Razlika je pouzdana ako 95% percentilni
# interval razlika ne sadrži nulu. (Identično prvoj i drugoj hibridnoj metodi.)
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
PRED_COL = "finalpercentage"
FEATURES = ["DA_score", "SA_score", "LLM_score", "LLM_confidence"]

# Stari nazivi stupaca koji se automatski preimenuju u nove (radi starijih
# ulaznih datoteka). Prepoznavanje je neovisno o velikim/malim slovima i "_".
COLUMN_ALIASES = {
    "DA_prcnt":          "DA_score",
    "SA_prcnt":          "SA_score",
    "LLM_prcnt":         "LLM_score",
    "Claude_prcnt":      "LLM_score",
    "Claude_score":      "LLM_score",
    "Claude_confidence": "LLM_confidence",
    "Teacher_prcnt":     "Teacher_score",
}

# "Metode" ovdje = ulazni signali + finalna arbitražna ocjena
BASELINE_KEYS = ["DA_score", "SA_score", "LLM_score", PRED_COL]

BASELINE_LABELS = {
    "DA_score":  "DA",
    "SA_score":  "SA",
    "LLM_score": "LLM (prior score)",
    PRED_COL:    "LLM arbiter",
}

BASELINE_COLORS = {
    "DA_score":  "#93c5fd",
    "SA_score":  "#60a5fa",
    "LLM_score": "#f59e0b",
    PRED_COL:    "#dc2626",
}

# Pojednostavljene kategorije `decisionbasis` slobodnog teksta
DB_CATEGORY_ORDER = ["DA only", "SA only", "LLM only",
                     "multi-method (2 or 3)", "kombinacija (unspecified)",
                     "other/unclear"]
DB_CATEGORY_COLORS = {
    "DA only":                    "#93c5fd",
    "SA only":                    "#34d399",
    "LLM only":                   "#f59e0b",
    "multi-method (2 or 3)":      "#8b5cf6",
    "kombinacija (unspecified)":  "#dc2626",
    "other/unclear":              "#9ca3af",
}

# Prikazni naziv kategorije SAMO za graf (x-os)
DB_CATEGORY_DISPLAY = {
    "kombinacija (unspecified)": "combination of methods used",
}
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 1. UČITAVANJE
# ---------------------------------------------------------------------------

def _norm(name) -> str:
    return "".join(ch for ch in str(name).lower() if ch.isalnum())


def harmonize_columns(df: pd.DataFrame, verbose: bool = False) -> pd.DataFrame:
    """Preimenuj stupce u očekivane nazive: (1) stari nazivi iz COLUMN_ALIASES,
    (2) razlike u velikim/malim slovima, razmacima i '_'."""
    wanted = FEATURES + [TARGET, PRED_COL, "decisionbasis"]
    lookup = {_norm(c): c for c in df.columns}
    renames = {}
    for want in wanted:
        if want in df.columns:
            continue
        if _norm(want) in lookup:
            renames[lookup[_norm(want)]] = want
            continue
        for old, new in COLUMN_ALIASES.items():
            if new == want and _norm(old) in lookup and lookup[_norm(old)] not in renames:
                renames[lookup[_norm(old)]] = want
                break
    if renames:
        if verbose:
            print(f"[INFO] Preimenovani stupci prema očekivanim nazivima: {renames}")
        df = df.rename(columns=renames)
    return df


def load_and_prepare(path: str) -> tuple:
    """Učitaj CSV, pretvori u float, imputiraj NaN.
    Vraća (df, has_confidence, has_decisionbasis)."""
    if not os.path.isfile(path):
        sys.exit(f"[GREŠKA] Datoteka ne postoji na putanji koju Python vidi: '{path}' "
                 f"(apsolutno: '{os.path.abspath(path)}'). "
                 f"Provjeri radni direktorij iz kojeg pokrećeš skriptu.")

    attempts = []
    df = None
    for sep in (";", ",", "\t"):
        for dec in (",", "."):
            try:
                tmp = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig",
                                  quotechar='"')
                tmp.columns = [str(c).strip() for c in tmp.columns]
                tmp = tmp.loc[:, ~tmp.columns.str.match(r"^Unnamed", na=False) |
                                  tmp.notna().any(axis=0)]
                tmp = tmp.dropna(axis=1, how="all")
                tmp = harmonize_columns(tmp)

                ok = TARGET in tmp.columns and PRED_COL in tmp.columns
                attempts.append((sep, dec, list(tmp.columns), len(tmp), ok))

                if ok and len(tmp) >= 1:
                    df = tmp
                    break
            except Exception as e:
                attempts.append((sep, dec, f"ERROR: {e}", None, False))
                continue
        if df is not None:
            break

    if df is None:
        print(f"[GREŠKA] Ne mogu učitati '{path}' s valjanim stupcima "
              f"'{TARGET}' i '{PRED_COL}'.")
        print(f"        Ako nedostaje '{PRED_COL}', vjerojatno je zadan ULAZ za arbitra "
              f"umjesto njegovog IZLAZA (Hybrid_3_final_decision_<FER|ABU>.csv).")
        print("[DEBUG] Pokušaji parsiranja (separator, decimalni znak, stupci/greška):")
        for sep, dec, cols_or_err, nrows, ok in attempts:
            sep_label = {";": "';'", ",": "','", "\t": "'\\t'"}[sep]
            print(f"   sep={sep_label:>6s} dec='{dec}'  redaka={nrows}  "
                  f"stupci_pronađeni={ok}  → {cols_or_err}")
        sys.exit(1)

    renamed = harmonize_columns(df.copy(), verbose=False)  # no-op; nazivi već usklađeni
    print(f"[INFO] Stupci (nakon usklađivanja naziva): {list(renamed.columns)}")

    required = ["DA_score", "SA_score", "LLM_score", PRED_COL]
    missing_required = [c for c in required if c not in df.columns]
    if missing_required:
        print(f"[DEBUG] Stupci pronađeni u datoteci: {[repr(c) for c in df.columns]}")
        sys.exit(f"[GREŠKA] Nedostaju obavezni stupci: {missing_required}")

    has_confidence = "LLM_confidence" in df.columns
    if not has_confidence:
        print("[UPOZORENJE] Stupac 'LLM_confidence' nije pronađen – kriterij F i "
              "raščlamba po pouzdanosti bit će preskočeni.")
        FEATURES.remove("LLM_confidence")

    has_decisionbasis = "decisionbasis" in df.columns
    if not has_decisionbasis:
        print("[UPOZORENJE] Stupac 'decisionbasis' nije pronađen – panel s "
              "raščlambom po osnovi arbitražne odluke bit će preskočen.")

    numeric_cols = required + (["LLM_confidence"] if has_confidence else [])
    for col in numeric_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    n_nan = df["DA_score"].isna().sum()
    if n_nan:
        df["DA_score"] = df["DA_score"].fillna(-1)
        print(f"[INFO] DA_score: {n_nan} NaN → -1 (oznaka 'nepoznato', isključeno iz DA metrika)")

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

    # Neuspjele odluke arbitra (status ≠ "ok" ili prazna finalna ocjena) se
    # ISKLJUČUJU iz evaluacije – ne popunjavaju se, jer bi to iskrivilo metrike.
    failed = df[PRED_COL].isna()
    if "arbiter_status" in df.columns:
        failed |= df["arbiter_status"].astype(str).str.strip().str.lower() != "ok"
    if "decisionbasis" in df.columns:
        failed |= df["decisionbasis"].astype(str).str.strip().str.upper() == "GREŠKA"
    n_failed = int(failed.sum())
    df.attrs["n_total"] = len(df)
    df.attrs["n_failed"] = n_failed
    if n_failed:
        ids = df.loc[failed, "idtograde"].tolist() if "idtograde" in df.columns else []
        print(f"[UPOZORENJE] {n_failed}/{len(df)} rješenja bez valjane odluke arbitra – "
              f"ISKLJUČENA iz evaluacije. idtograde: {ids[:30]}{' …' if len(ids) > 30 else ''}")
        df = df.loc[~failed].copy()

    # finalpercentage – arbitar je ranije povremeno miješao skalu 0–1 i 0–100.
    big = df[PRED_COL] > FINAL_RESCALE_ABOVE
    if big.sum():
        df.loc[big, PRED_COL] = df.loc[big, PRED_COL] / 100.0
        print(f"[UPOZORENJE] {PRED_COL}: {int(big.sum())} vrijednosti > {FINAL_RESCALE_ABOVE:g} – "
              f"pretpostavljena skala 0-100 i preskalirano na 0-1. "
              f"PROVJERI izvorne podatke ako ovo nije očekivano.")
    df[PRED_COL] = df[PRED_COL].clip(0, 1)

    df[TARGET] = pd.to_numeric(df[TARGET], errors="coerce")
    df[TARGET] = df[TARGET].fillna(df[TARGET].median())
    df = df.reset_index(drop=True)

    if has_decisionbasis:
        df["decisionbasis"] = df["decisionbasis"].astype(str).str.strip()
        df["decisionbasis_cat"] = df["decisionbasis"].apply(simplify_decisionbasis)

    print(f"[INFO] Učitano {df.attrs.get('n_total', len(df))} redova; "
          f"u evaluaciji {len(df)} (isključeno {df.attrs.get('n_failed', 0)}).")
    return df, has_confidence, has_decisionbasis


def simplify_decisionbasis(s: str) -> str:
    """Slobodan tekst arbitra -> pojednostavljena kategorija.
    Traže se riječi 'DA'/'SA'/'LLM' kao cijele riječi."""
    s_low = s.lower()
    has_da  = bool(re.search(r"\bda\b", s_low))
    has_sa  = bool(re.search(r"\bsa\b", s_low))
    has_llm = bool(re.search(r"\bllm\b", s_low))
    n_methods = has_da + has_sa + has_llm

    if n_methods >= 2:
        return "multi-method (2 or 3)"
    if has_da:
        return "DA only"
    if has_sa:
        return "SA only"
    if has_llm:
        return "LLM only"
    if re.search(r"kombinacij|combin", s_low):   # hr. "kombinacija", eng. "combination"
        return "kombinacija (unspecified)"
    return "other/unclear"


# ---------------------------------------------------------------------------
# 2. DETEKCIJA ZA RUČNI PREGLED (identično prvoj i drugoj hibridnoj metodi)
# ---------------------------------------------------------------------------

def signal_std(df: pd.DataFrame) -> pd.Series:
    """Populacijska std (ddof=0) triju ulaznih signala (DA, SA, LLM) po
    rješenju, za kriterij G. Za DA = -1 vraća NaN (ne ulazi u G)."""
    sig = df[["DA_score", "SA_score", "LLM_score"]]
    return sig.std(axis=1, ddof=0).where(df["DA_score"] != -1)


def flag_manual(df: pd.DataFrame,
                sa_llm_threshold: float = B_SA_LLM_DIFF,
                confidence_threshold: float = F_CONF_BELOW,
                signal_std_threshold: float = G_SIGNAL_STD,
                min_criteria: int = MIN_CRITERIA,
                pred_col: str = PRED_COL) -> tuple:
    """
    Označi rješenja za ručni pregled (kriteriji A–H, identično prvoj i drugoj
    hibridnoj metodi). Rješenje se označava ako zadovolji NAJMANJE
    `min_criteria` kriterija. Kriterij H koristi finalnu ocjenu arbitra.

    Vraća: (manual, reasons, n_criteria, criteria_met)

    Kriteriji:
      A) |DA − SA| > A_DA_SA_DIFF
      B) |SA − LLM| > B_SA_LLM_DIFF
      C) |DA − LLM| > C_DA_LLM_DIFF
      D) DA < D_DA_BELOW
      E) SA > E_SA_ABOVE i LLM < E_LLM_BELOW
      F) LLM_confidence < F_CONF_BELOW
      G) σ(DA, SA, LLM) > G_SIGNAL_STD
      H) H_PRED_LOW ≤ finalna ocjena arbitra ≤ H_PRED_HIGH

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

    sig_std = signal_std(df)
    flag_g = sig_std > signal_std_threshold                         # G

    pred = df[pred_col]
    flag_h = (pred >= H_PRED_LOW) & (pred <= H_PRED_HIGH)           # H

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
    print(f"       H: {onoff(H_PRED_LOW <= H_PRED_HIGH, f'{H_PRED_LOW:.2f} ≤ finalna ocjena arbitra ≤ {H_PRED_HIGH:.2f}')}")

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
# 3. METRIKE: RMSE + ICC(2,1)  (identično prvoj i drugoj hibridnoj metodi)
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


SUMMARY_COLS = ["Skupina", "Metoda", "n", "RMSE", "RMSE_pp", "MAE_pp", "MBE_pp",
                "ICC_21", "ICC_21_CI", "ICC_21_p", "ICC_21_interpret"]


def metrics_row(skupina: str, label: str, yt, yp) -> dict:
    yt, yp = np.array(yt, dtype=float), np.array(yp, dtype=float)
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
# 4. SUMMARY TABLICA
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


def build_summary(df: pd.DataFrame, has_confidence: bool,
                  has_decisionbasis: bool) -> pd.DataFrame:
    rows = []

    def separator(title):
        return {k: (title if k in ("Skupina", "Metoda") else "") for k in SUMMARY_COLS}

    def add_all(skupina, mask):
        sub = df[mask]
        for key in BASELINE_KEYS:
            s2 = sub[sub[key] != -1]   # isključi DA = 'nepoznato'
            rows.append(metrics_row(skupina, BASELINE_LABELS[key], s2[TARGET], s2[key]))

    add_all("Sva rješenja",          pd.Series(True, index=df.index))
    if review_enabled(df):
        add_all("Automatski ocijenjeno", ~df["needs_manual_review"])
        add_all("Za ručni pregled",       df["needs_manual_review"])

    if has_confidence:
        add_all("Visoka pouzdanost (≥0.75)",  df["LLM_confidence"] >= 0.75)
        add_all("Srednja pouzdanost (0.5–0.75)",
                (df["LLM_confidence"] >= 0.50) & (df["LLM_confidence"] < 0.75))
        add_all("Niska pouzdanost (<0.50)",   df["LLM_confidence"] < 0.50)

    if has_decisionbasis:
        rows.append(separator("─── decisionbasis kategorije ───"))
        for cat in DB_CATEGORY_ORDER:
            mask = df["decisionbasis_cat"] == cat
            if mask.sum() == 0:
                continue
            sub = df[mask]
            rows.append(metrics_row(f"decisionbasis = {cat}", BASELINE_LABELS[PRED_COL],
                                    sub[TARGET], sub[PRED_COL]))

    if "tasksourceid" in df.columns:
        rows.append(separator("─── po zadatku ───"))
        for tid in sorted(df["tasksourceid"].dropna().unique()):
            sub = df[df["tasksourceid"] == tid]
            rows.append(metrics_row(f"Task {tid}", BASELINE_LABELS[PRED_COL],
                                    sub[TARGET], sub[PRED_COL]))

    return pd.DataFrame(rows, columns=SUMMARY_COLS)


# ---------------------------------------------------------------------------
# 5. DIJAGNOSTIKA VELIKIH ODSTUPANJA (identično prvoj i drugoj hibridnoj metodi)
# ---------------------------------------------------------------------------

def diagnostic_large_errors(df: pd.DataFrame, pred_col: str,
                            model_label: str, threshold: float) -> tuple:
    """
    DIJAGNOSTIKA (nije kriterij): usporedi finalnu ocjenu s ocjenom nastavnika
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
        f" |{pred_col} − {TARGET}| > {threshold:.2f}",
        " Koristi ocjenu nastavnika: služi samo za naknadnu analizu i NE utječe",
        (" na oznake za ručni pregled ni na metrike." if review_enabled(df)
         else " na metrike."),
        "─" * 70,
        f"  Velikih odstupanja:                 {n_large}/{N} ({pct(n_large, N)})",
    ]

    show = [c for c in ["tasksourceid", "idtograde"] if c in df.columns]
    show += [c for c in FEATURES if c in df.columns] + [TARGET, pred_col]
    if "decisionbasis_cat" in df.columns:
        show.append("decisionbasis_cat")
    tab = df.loc[large, show].copy()
    tab["pogreska"] = err[large]

    # Bez ručnog pregleda: samo popis velikih odstupanja, bez podjele na
    # označena/neoznačena rješenja.
    if not review_enabled(df):
        lines += [
            "",
            f"  Prosječna pogreška (predikcija − nastavnik): {err.mean():+.4f}",
            f"  Udio predikcija unutar 0,20 od nastavnika:   {100 * (err.abs() <= 0.20).mean():.1f}%",
            "",
            "  Po pragu odstupanja (broj rješenja):",
        ]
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
        f"  Prosječna pogreška (predikcija − nastavnik): {err.mean():+.4f}",
        f"  Udio predikcija unutar 0,20 od nastavnika:   {100 * (err.abs() <= 0.20).mean():.1f}%",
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
# 6. VIZUALIZACIJA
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
                 has_decisionbasis: bool, output_path: str):
    """
    Slika (a)–(d) [+ (e)–(f) ako has_decisionbasis]:
      (a) ocjena arbitra vs. ocjena nastavnika
      (b) distribucija pogreške arbitra
      (c) RMSE i (d) ICC(2,1): DA, SA, prijašnja LLM ocjena i arbitar
      (e)/(f) RMSE i ICC(2,1) po kategoriji decisionbasis
    """
    manual = df["needs_manual_review"].astype(bool) if review_enabled(df) else None
    n_rows = 3 if has_decisionbasis else 2
    fig = plt.figure(figsize=(16, 12.5 if n_rows == 2 else 18.5))
    gs = gridspec.GridSpec(n_rows, 2, figure=fig, hspace=0.40, wspace=0.30)
    ax1, ax2 = fig.add_subplot(gs[0, 0]), fig.add_subplot(gs[0, 1])
    ax3, ax4 = fig.add_subplot(gs[1, 0]), fig.add_subplot(gs[1, 1])
    axes = [ax1, ax2, ax3, ax4]

    scatter_panel(ax1, df, manual, PRED_COL, "Arbiter score vs. teacher", "Arbiter score (%)")
    error_panel(ax2, df, manual, PRED_COL, "Error \u2014 LLM arbiter",
                "Error (arbiter \u2212 teacher, pp)")

    base_rows = summary[summary["Skupina"] == "Sva rješenja"]
    labels = [BASELINE_LABELS[k] for k in BASELINE_KEYS]
    colors = [BASELINE_COLORS[k] for k in BASELINE_KEYS]
    bold = [k == PRED_COL for k in BASELINE_KEYS]
    rmse_vals, icc_vals = [], []
    for k in BASELINE_KEYS:
        row = base_rows[base_rows["Metoda"] == BASELINE_LABELS[k]]
        ok = len(row) and row.iloc[0]["RMSE"] is not None
        rmse_vals.append(float(row.iloc[0]["RMSE"]) if ok else 0.0)
        icc_vals.append(float(row.iloc[0]["ICC_21"]) if ok else 0.0)
    rmse_panel(ax3, labels, rmse_vals, colors, bold,
               "RMSE \u2014 individual methods vs. arbiter", 20)
    icc_panel(ax4, labels, icc_vals, colors, bold,
              "ICC(2,1) \u2014 individual methods vs. arbiter", 20)

    if has_decisionbasis:
        cat_rows = summary[summary["Skupina"].astype(str).str.startswith("decisionbasis = ", na=False)]
        cats, cat_n, cat_rmse, cat_icc = [], [], [], []
        for cat in DB_CATEGORY_ORDER:
            row = cat_rows[cat_rows["Skupina"] == f"decisionbasis = {cat}"]
            if len(row) == 0 or row.iloc[0]["RMSE"] is None or pd.isna(row.iloc[0]["RMSE"]):
                continue
            cats.append(cat); cat_n.append(int(row.iloc[0]["n"]))
            cat_rmse.append(float(row.iloc[0]["RMSE"])); cat_icc.append(float(row.iloc[0]["ICC_21"]))
        if cats:
            cl = [f"{DB_CATEGORY_DISPLAY.get(c, c)}\n(n={n})" for c, n in zip(cats, cat_n)]
            cc = [DB_CATEGORY_COLORS[c] for c in cats]
            ax5, ax6 = fig.add_subplot(gs[2, 0]), fig.add_subplot(gs[2, 1])
            rmse_panel(ax5, cl, cat_rmse, cc, [False] * len(cats),
                       "RMSE by stated decision basis", 20)
            icc_panel(ax6, cl, cat_icc, cc, [False] * len(cats),
                      "ICC(2,1) by stated decision basis", 20)
            axes += [ax5, ax6]

    add_panel_labels(fig, axes)
    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Graf spremljen: {output_path}")
    plt.close()


# ---------------------------------------------------------------------------
# MAIN
# ---------------------------------------------------------------------------

def parse_args():
    p = argparse.ArgumentParser(
        description="LLM-as-Hybrid (arbiter) – analiza i vizualizacija treće hibridne metode")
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
    p.add_argument("--manual-review", dest="manual_review",
                   action=argparse.BooleanOptionalAction, default=MANUAL_REVIEW,
                   help="Traži i označi sumnjiva rješenja za ručni pregled "
                        "(--manual-review) ili ne (--no-manual-review). "
                        "Zadano: MANUAL_REVIEW na vrhu skripte.")
    p.add_argument("--n-boot", type=int, default=N_BOOT,
                   help=f"Broj bootstrap ponavljanja za razliku ICC(2,1) "
                        f"(zadano {N_BOOT}; seed {BOOT_SEED}).")
    p.add_argument("--no-plot", action="store_true")
    return p.parse_args()


def main():
    args = parse_args()
    if not args.manual_review and NO_REVIEW_SUBDIR:
        out_dir, out_name = os.path.split(args.output)
        args.output = os.path.join(out_dir, NO_REVIEW_SUBDIR, out_name)
    os.makedirs(os.path.dirname(args.output) or ".", exist_ok=True)

    print("=" * 70)
    print(" LLM-AS-HYBRID (ARBITER) – analiza treće hibridne metode")
    print(f" Ručni pregled: {'UKLJUČEN – traže se i označavaju sumnjiva rješenja' if args.manual_review else 'ISKLJUČEN – sumnjiva rješenja se ne traže ni ne označavaju'}")
    print("=" * 70)

    df, has_confidence, has_decisionbasis = load_and_prepare(args.input)
    df.attrs["manual_review"] = bool(args.manual_review)

    if args.manual_review:
        manual_flag, reasons, n_criteria, criteria_met = flag_manual(
            df,
            sa_llm_threshold=args.sa_llm_threshold,
            confidence_threshold=args.confidence_threshold,
            signal_std_threshold=args.signal_std_threshold,
            min_criteria=args.min_criteria,
            pred_col=PRED_COL)
        df.attrs["min_criteria"]  = max(1, int(args.min_criteria))
        df["signal_std"]          = signal_std(df).round(4)
        df["n_criteria"]          = n_criteria
        df["criteria_met"]        = criteria_met
        df["needs_manual_review"] = manual_flag
        df["manual_reason"]       = reasons
    else:
        # Kriteriji A–H se ne računaju; nijedno rješenje nije označeno.
        print("[INFO] Ručni pregled isključen – kriteriji A–H se ne računaju.")

    summary = build_summary(df, has_confidence, has_decisionbasis)

    # Dijagnostika (ne utječe na oznake ni metrike).
    diag_err, diag_large, diag_lines = diagnostic_large_errors(
        df, PRED_COL, BASELINE_LABELS[PRED_COL], args.diag_threshold)
    df["error"]       = diag_err      # finalpercentage − Teacher_score
    df["large_error"] = diag_large

    print(f"\n=== PAIRED BOOTSTRAP ICC(2,1) ({args.n_boot:,} ponavljanja) ===")
    boot_df, boot_lines = bootstrap_icc_diff(
        df, PRED_COL, BASELINE_LABELS[PRED_COL], n_boot=args.n_boot)

    print("\n=== SUMMARY TABLICA ===\n")
    print(summary.to_string(index=False))

    id_cols   = [c for c in ["tasksourceid", "idtask", "idtograde", "idgraded"] if c in df.columns]
    conf_col  = ["LLM_confidence"] if has_confidence else []
    db_cols   = ["decisionbasis", "decisionbasis_cat"] if has_decisionbasis else []
    base_cols = ["DA_score", "SA_score", "LLM_score"] + conf_col
    score_cols = (id_cols + base_cols + [TARGET, PRED_COL] + db_cols
                  + REVIEW_COLS + ["error", "large_error"])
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
        # Graf ima samo dva retka panela (bez raščlambe po decisionbasis);
        # ta raščlamba ostaje u summary.csv i report.txt.
        plot_results(df, summary, False, plot_path)

    # ── Tekstualni sažetak ──────────────────────────────────────────────────
    report_lines = [
        "=" * 70,
        " SAŽETAK – LLM-AS-HYBRID (ARBITER)",
        " (finalna ocjena arbitra nije učena iz ocjena nastavnika → izravno",
        "  out-of-sample; nije potrebna unakrsna validacija)",
        "=" * 70,
        f"  Rješenja u evaluaciji: {len(df)}"
        f"  (ukupno {df.attrs.get('n_total', len(df))}, bez valjane odluke arbitra "
        f"i isključeno: {df.attrs.get('n_failed', 0)})",
    ]
    if "arbiter_model" in df.columns:
        models = sorted(df["arbiter_model"].dropna().astype(str).unique())
        report_lines.append(f"  Model arbitra: {', '.join(models)}")
    if "arbiter_timestamp" in df.columns:
        ts = df["arbiter_timestamp"].dropna().astype(str)
        if len(ts):
            report_lines.append(f"  Vrijeme poziva: {ts.min()} – {ts.max()}")
    report_lines.append("")
    base_rows = summary[summary["Skupina"] == "Sva rješenja"]
    for key in BASELINE_KEYS:
        row = base_rows[base_rows["Metoda"] == BASELINE_LABELS[key]]
        star = " ★ FINALNA ARBITRAŽNA OCJENA" if key == PRED_COL else ""
        if len(row) and row.iloc[0]["RMSE"] is not None:
            r = row.iloc[0]
            report_lines.append(
                f"  {BASELINE_LABELS[key]:<25s}{star}\n"
                f"    ICC(2,1):  {r['ICC_21']}  {r['ICC_21_CI']}  → {r['ICC_21_interpret']}\n"
                f"    RMSE:      {r['RMSE']}  ({r['RMSE_pp']} pp)\n"
                f"    MAE:       {r['MAE_pp']} pp\n"
                f"    MBE:       {r['MBE_pp']} pp\n"
            )
    report_lines += [review_report_line(df), ""]

    if has_decisionbasis:
        report_lines += [
            "─" * 70,
            " ICC(2,1) PO DECISIONBASIS KATEGORIJI (finalna ocjena)",
            "─" * 70,
        ]
        cat_rows = summary[summary["Skupina"].astype(str).str.startswith("decisionbasis = ", na=False)]
        for _, r in cat_rows.iterrows():
            if r["ICC_21"] is not None and not pd.isna(r["ICC_21"]):
                report_lines.append(
                    f"  {r['Skupina']:<45s}  n={r['n']:<4}  ICC={r['ICC_21']}  "
                    f"RMSE={r['RMSE']}  → {r['ICC_21_interpret']}"
                )
            else:
                report_lines.append(f"  {r['Skupina']:<45s}  n={r['n']:<4}  (premalo podataka)")
        report_lines.append("")

    if has_confidence:
        conf_rows = summary[
            summary["Skupina"].astype(str).str.startswith(
                ("Visoka pouzdanost", "Srednja pouzdanost", "Niska pouzdanost"), na=False
            ) & (summary["Metoda"] == BASELINE_LABELS[PRED_COL])
        ]
        report_lines += [
            "─" * 70,
            " ICC(2,1) PO RAZINI POUZDANOSTI PRIJAŠNJE LLM OCJENE (finalna ocjena)",
            "─" * 70,
        ]
        for _, r in conf_rows.iterrows():
            if r["ICC_21"] is not None and not pd.isna(r["ICC_21"]):
                report_lines.append(
                    f"  {r['Skupina']:<35s}  n={r['n']}  ICC={r['ICC_21']}  "
                    f"RMSE={r['RMSE']}  → {r['ICC_21_interpret']}"
                )
            else:
                report_lines.append(f"  {r['Skupina']:<35s}  n={r['n']}  (premalo podataka)")
        report_lines.append("")

    report_lines += boot_lines
    report_lines += diag_lines

    report_lines += [
        "=" * 70,
        " SUMMARY TABLICA",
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