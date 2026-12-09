"""
sql_summary_table.py
====================
Završna tablica metrika (RMSE, ICC(2,1)) za automatsko ocjenjivanje
SQL rješenja. Uspoređuje deset algoritama/konfiguracija:
  - Decision Tree (dubine 3, 4, 5, 6)
  - Random Forest (standardni i "deeper")
  - Gradient Boosting (standardni i lr=0.02)
  - Neuralna mreža (MLPRegressor)
  - Linearna regresija (Ridge)

Koristi fiksne featuri: DA_score, SA_score, LLM_score, LLM_confidence
(LLM_confidence je opcionalan — ako stupac ne postoji u ulaznom CSV-u,
skripta nastavlja raditi bez njega i bez confidence-deriviranih featura).

EVALUACIJA (out-of-sample):
  Oba glavna pokazatelja računaju se iz ISTIH out-of-fold (OOF) predikcija
  30-fold unakrsne validacije: svako rješenje predviđa model koji ga nije
  vidio u treniranju. Za svaki model tako postoji konzistentan par
      CV RMSE  +  CV ICC(2,1)
  i modeli se uspoređuju isključivo po tom paru. Full-sample (in-sample)
  RMSE/ICC se više NE računaju. Modeli trenirani na punom skupu zadržani su
  samo kao "produkcijski" modeli (stupci final_*, važnost featura, struktura
  stabla) i ne ulaze ni u jednu metriku.

KRITERIJI ZA RUČNI PREGLED (A–H, oznake kao u znanstvenom radu):
  (računaju se samo ako je MANUAL_REVIEW = True; vidi postavke na vrhu)
  A  |DA − SA|  > prag               (neslaganje dinamičke i statičke analize)
  B  |SA − LLM| > prag               (neslaganje statičke analize i LLM-a)
  C  |DA − LLM| > prag               (neslaganje dinamičke analize i LLM-a)
  D  DA < prag                       (vrlo niska ocjena dinamičke analize)
  E  SA > prag i LLM < prag          (ekstremno SA–LLM neslaganje; trenutno isključen)
  F  LLM_confidence < prag           (niska samo-prijavljena pouzdanost LLM-a)
  G  std(DA, SA, LLM) > prag         (ukupno raspršenje triju ulaznih signala)
  H  donja ≤ OOF predikcija ≤ gornja (srednja predikcija odabranog modela)

Izlaz:
  <o>_scores.csv   – po-rješenje: ocjene + OOF predikcije svih modela (oof_*),
                     fold u kojem je rješenje bilo testno (cv_fold), predikcije
                     modela treniranih na punom skupu (final_*) + flag
  <o>_summary.csv  – CV RMSE i CV ICC(2,1) (iz OOF predikcija) po skupinama,
                     modelima i taskovima
  <o>_bootstrap.csv – paired bootstrap razlike ICC(2,1) odabranog modela
                     prema DA, SA i LLM (oba ICC-a prema nastavniku;
                     N_BOOT ponavljanja, seed BOOT_SEED, 95% percentilni CI)
  <o>_report.txt   – tekstualni sažetak (uključuje odjeljke PAIRED BOOTSTRAP i DIJAGNOSTIKA:
                     velika odstupanja predikcije od ocjene nastavnika i koliko
                     ih je ulovljeno kriterijima za ručni pregled)
  <o>_plot.svg     – vizualizacija (najbolji model + usporedba svih algoritama)

Zahtjevi:
  pip install pandas scikit-learn scipy matplotlib

Upotreba:
  python sql_summary_table.py --input data.csv
  python sql_summary_table.py --input data.csv --output rezultati --signal-std-threshold 0.35
  python sql_summary_table.py --no-manual-review    (bez označavanja za ručni pregled)
"""

import sys
import os
import warnings
import argparse
import textwrap
import numpy as np
import pandas as pd
from scipy import stats
from sklearn.tree import DecisionTreeRegressor
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.model_selection import KFold, GroupKFold

# --- Analiza osjetljivosti: CV grupiran po zadatku (GroupKFold po idtask) ---
GROUP_CV = False


def _groups(df):
    """ID zadatka za GroupKFold: sva rješenja istog zadatka uvijek su u istom foldu."""
    if "idtask" not in df.columns:
        raise SystemExit("Za --group-cv ulazni CSV mora imati stupac 'idtask'.")
    return df["idtask"].values

from sklearn.base import clone
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec
from matplotlib.patches import FancyBboxPatch

warnings.filterwarnings("ignore")

# ===========================================================================
# ULAZNA DATOTEKA I IZLAZNI FOLDER  ← mijenjaj ovdje prilikom testiranja
# (može se nadjačati i iz naredbenog retka: --input, --output)
# ===========================================================================
DATA_DIR   = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'data')

# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts1_novih_random_500_v3_PSO.csv")
# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts2_novih_random_500_v2_BO.csv")

# INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts1_novih_random_500_v3_PSO_DA_binaran.csv")
INPUT_FILE = os.path.join(DATA_DIR, "hyb_ts2_novih_random_500_v2_BO_DA_binaran.csv")

OUTPUT_DIR    = os.path.join(os.environ.get("SPC_WORKDIR", "."), 'output', 'hybrid_1', 'ts2', 'v7')
OUTPUT_PREFIX = "summary"   # izlazi: summary_scores.csv, summary_report.txt, ...
                            # + podfolder "Best Decision Tree" unutar OUTPUT_DIR

# Kriterij odabira pobjedničkog modela (i najboljeg Decision Tree-a):
#   "icc"  → najviši CV ICC(2,1); pri izjednačenju niži CV RMSE
#   "rmse" → najniži CV RMSE;     pri izjednačenju viši CV ICC(2,1)
SELECTION_METRIC = "icc"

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
# Svi pragovi mijenjaju se SAMO OVDJE. Kad promijeniš vrijednost, promijeni
# i broj u komentaru uz nju.
# Rješenja s DA = -1 ("nepoznato") ne ulaze u kriterije koji koriste DA
# (A, C, D, G).
# ---------------------------------------------------------------------------
MIN_CRITERIA   = 5      # Rješenje se označava ako zadovolji NAJMANJE ovoliko kriterija
                        #   1 = dovoljan je bilo koji kriterij
                        #   2 = barem dva različita kriterija, itd.

A_DA_SA_DIFF   = 0.50   # A: |DA − SA| > 0,80      (1.00 → isključen)
B_SA_LLM_DIFF  = 0.50   # B: |SA − LLM| > 0,80     (1.00 → isključen)
C_DA_LLM_DIFF  = 0.50   # C: |DA − LLM| > 0,80     (1.00 → isključen)
                        #    Apsolutna razlika: hvata oba smjera i ne-binarne DA.
D_DA_BELOW     = 0.20   # D: DA < 0,20             (0.00 → isključen)
E_SA_ABOVE     = 0.50   # E: SA > 0,80 i LLM < E_LLM_BELOW
E_LLM_BELOW    = 0.30   # E: prag za LLM; 0,00 → E ISKLJUČEN (u radu: "effectively
                        #    inactive"). Za uključivanje vrati 0.20. Svako rješenje
                        #    koje zadovolji E zadovolji i B, pa bi isti signal
                        #    brojao kao dva glasa.
F_CONF_BELOW   = 0.80   # F: LLM_confidence < 0,75 (0.00 → isključen)
G_SIGNAL_STD   = 0.30   # G: σ(DA, SA, LLM) > 0,37   (1.00 → isključen)
                        #    Populacijska std (ddof=0, dijeli se s N = 3) triju
                        #    ulaznih signala po rješenju; raspon 0 – 0,471.
                        #    Orijentacijski:
                        #      1/1/0,5 → 0,24;  1/0,8/0,3 → 0,29;  1/0,3/0,2 → 0,36;
                        #      0/0,5/1 → 0,41;  0/0,9/0,9 → 0,42;  0/1/1 → 0,47.
                        #    Odnos prema uzoračkoj std: σ = s · √(2/3) ≈ 0,8165 · s,
                        #    pa 0,37 ≈ prijašnjem uzoračkom pragu 0,45.
                        #    Oprez: vrijedi
                        #      σ² = (|DA−SA|² + |SA−LLM|² + |DA−LLM|²) / 9,
                        #    pa razlika para > d daje σ > d/3 · √(3/2) ≈ 0,408·d
                        #    (npr. d = 0,80 → σ > 0,33; d = 0,90 → σ > 0,37).
                        #    Uz prag ispod te granice svako rješenje koje zadovolji
                        #    A, B ili C zadovolji i G.
H_PRED_LOW     = 0.50   # H: 0,40 ≤ OOF predikcija odabranog modela ≤ 0,75 (donja granica)
H_PRED_HIGH    = 0.60   # H: gornja granica. Isključenje: H_PRED_LOW = 1.00, H_PRED_HIGH = 0.00
# Napomena: MIN_CRITERIA, B, F i G mogu se za pojedino pokretanje nadjačati
# iz naredbenog retka: --min-criteria, --sa-llm-threshold,
# --confidence-threshold, --signal-std-threshold.
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
TARGET   = "Teacher_score"
FEATURES = ["DA_score", "SA_score", "LLM_score", "LLM_confidence"]

# Redoslijed, nazivi i boje svih modela u usporedbi
MODEL_KEYS = ["dt3", "dt4", "dt5", "dt6", "rf", "rf_deep", "gb", "gb_lr02", "mlp", "ridge"]

# Podskup MODEL_KEYS koji su Decision Tree konfiguracije (za zasebnu DT usporedbu/izvoz)
DT_KEYS = ["dt3", "dt4", "dt5", "dt6"]

MODEL_LABELS = {
    "dt3":     "Decision Tree (depth=3)",
    "dt4":     "Decision Tree (depth=4)",
    "dt5":     "Decision Tree (depth=5)",
    "dt6":     "Decision Tree (depth=6)",
    "rf":      "Random Forest",
    "rf_deep": "Random Forest (deeper)",
    "gb":      "Gradient Boosting",
    "gb_lr02": "Gradient Boosting (lr=0.02)",
    "mlp":     "Neural Network (MLP)",
    "ridge":   "Linear Reg. (Ridge)",
}

MODEL_COLORS = {
    "dt3":     "#93c5fd",
    "dt4":     "#60a5fa",
    "dt5":     "#3b82f6",
    "dt6":     "#1d4ed8",
    "rf":      "#f59e0b",
    "rf_deep": "#b45309",
    "gb":      "#10b981",
    "gb_lr02": "#047857",
    "mlp":     "#8b5cf6",
    "ridge":   "#dc2626",
}

# Modeli kojima je potrebna standardizacija ulaza (osjetljivi na skalu)
SCALED_MODELS = {"mlp", "ridge"}

# Broj foldova unakrsne validacije i prefiksi stupaca s predikcijama
N_SPLITS   = 30
OOF_PREFIX = "oof_"     # out-of-fold predikcije → SVE metrike i usporedbe
FULL_PREFIX = "final_"  # model treniran na punom skupu → samo produkcija

# Stupci vezani uz ručni pregled u scores.csv (postoje samo kad je
# MANUAL_REVIEW = True; inače se preskaču jer nisu izračunati)
REVIEW_COLS = ["signal_std", "n_criteria", "criteria_met",
               "needs_manual_review", "manual_reason"]
# ---------------------------------------------------------------------------



# ---------------------------------------------------------------------------
# DIJAGNOSTIKA – NIJE kriterij za ručni pregled
# Koristi ocjenu nastavnika, pa služi SAMO za naknadnu analizu: gdje sustav
# najviše griješi, koliko takvih rješenja kriteriji A–H ulove i koje ocjene
# vrijedi ručno provjeriti u ulaznim podacima. Ne utječe na
# needs_manual_review ni na ijednu metriku (RMSE, ICC, summary tablicu).
# Može se nadjačati iz naredbenog retka: --diag-threshold.
# ---------------------------------------------------------------------------
DIAG_ERROR_ABOVE = 0.30   # dijagnostika: |predikcija − nastavnik| > 0,30 → "veliko odstupanje"

# ── Paired bootstrap razlike ICC(2,1): hibrid vs. pojedinačne metode ────────
# Svaki ICC(2,1) računa se prema ocjenama nastavnika. U svakom ponavljanju
# rješenja se izvlače s ponavljanjem (veličina uzorka = n), pri čemu svako
# rješenje zadržava ocjenu nastavnika i ocjene svih metoda, pa se oba ICC-a
# računaju na istim rješenjima. Razlika je pouzdana ako 95% percentilni
# interval razlika ne sadrži nulu.
N_BOOT    = 10_000
BOOT_SEED = 42
BOOT_CI   = 95           # percentilni interval (%)
INDIVIDUAL_METHODS = ["DA_score", "SA_score", "LLM_score"]
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 1. UČITAVANJE
# ---------------------------------------------------------------------------

def load_and_prepare(path: str) -> pd.DataFrame:
    """Učitaj CSV, pretvori u float, imputiraj NaN."""
    if not os.path.isfile(path):
        sys.exit(f"[GREŠKA] Datoteka ne postoji na putanji koju Python vidi: '{path}' "
                 f"(apsolutno: '{os.path.abspath(path)}'). "
                 f"Provjeri radni direktorij iz kojeg pokrećeš skriptu.")

    attempts = []
    df = None
    for sep in (";", ",", "\t"):
        for dec in (",", "."):
            try:
                # encoding="utf-8-sig" uklanja BOM ako ga Excel doda na početak datoteke
                tmp = pd.read_csv(path, sep=sep, decimal=dec, encoding="utf-8-sig")
                # ukloni razmake u imenima stupaca i potpuno prazne/"Unnamed" stupce
                # (ostaju npr. od pratećih ';;' na kraju retka)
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
        return "".join(ch for ch in str(name).lower()
                       if ch.isalnum())
    expected = FEATURES + [TARGET]
    lookup = {_norm(c): c for c in df.columns}
    renames = {}
    for want in expected:
        if want not in df.columns and _norm(want) in lookup:
            renames[lookup[_norm(want)]] = want
    if renames:
        print(f"[INFO] Preimenovani stupci prema očekivanim nazivima: {renames}")
        df = df.rename(columns=renames)

    missing_cols = [f for f in FEATURES if f not in df.columns]
    if missing_cols:
        print(f"[DEBUG] Stupci pronađeni u datoteci: {[repr(c) for c in df.columns]}")
        optional = [c for c in missing_cols if c == "LLM_confidence"]
        required = [c for c in missing_cols if c != "LLM_confidence"]
        if required:
            sys.exit(f"[GREŠKA] Nedostaju obavezni stupci: {required}")
        for col in optional:
            print(f"[UPOZORENJE] Stupac '{col}' nije pronađen – feature će biti izostavljen.")
            FEATURES.remove(col)

    for col in FEATURES + [TARGET]:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    # DA_score je gotovo binarna (0/1) s NaN → -1 kao "nepoznato"
    n_nan = df["DA_score"].isna().sum()
    if n_nan:
        df["DA_score"] = df["DA_score"].fillna(-1)
        print(f"[INFO] DA_score: {n_nan} NaN → -1 (oznaka 'nepoznato')")

    # SA i LLM → median
    for col in ["SA_score", "LLM_score"]:
        n_nan = df[col].isna().sum()
        if n_nan:
            med = df[col].median()
            df[col] = df[col].fillna(med)
            print(f"[INFO] {col}: {n_nan} NaN → median ({med:.3f})")

    if "LLM_confidence" in df.columns:
        n_nan = df["LLM_confidence"].isna().sum()
        if n_nan:
            med = df["LLM_confidence"].median()
            df["LLM_confidence"] = df["LLM_confidence"].fillna(med)
            print(f"[INFO] LLM_confidence: {n_nan} NaN → median ({med:.3f})")
        if df["LLM_confidence"].max() > 1.5:
            df["LLM_confidence"] = df["LLM_confidence"] / 100.0
            print("[INFO] LLM_confidence: vrijednosti > 1 – pretvoreno iz 0–100 u 0–1")
        print(f"[INFO] LLM_confidence: raspon [{df['LLM_confidence'].min():.3f}, "
              f"{df['LLM_confidence'].max():.3f}], "
              f"medijan {df['LLM_confidence'].median():.3f}")

    df[TARGET] = df[TARGET].fillna(df[TARGET].median())

    print(f"[INFO] Učitano {len(df)} redova.")
    return df


# ---------------------------------------------------------------------------
# 2. ENGINEERED FEATURI
# ---------------------------------------------------------------------------

def engineer_features(df: pd.DataFrame) -> tuple:
    """Dodaj agregacijske featuri koji poboljšavaju model.
    Confidence-derivirani featuri (ako je LLM_confidence dostupan) ulaze
    u ISTI skup featura koji koriste svi modeli (stabla, ansambli, MLP, Ridge)."""
    eng = []
    vals = df[["SA_score", "LLM_score"]]

    df["_sa_llm_mean"] = vals.mean(axis=1);  eng.append("_sa_llm_mean")
    df["_sa_llm_std"]  = vals.std(axis=1);   eng.append("_sa_llm_std")
    df["_sa_llm_min"]  = vals.min(axis=1);   eng.append("_sa_llm_min")
    df["_sa_llm_max"]  = vals.max(axis=1);   eng.append("_sa_llm_max")

    da_known = df["DA_score"].replace(-1, np.nan)
    df["_da_x_sa"]     = da_known.fillna(0) * df["SA_score"];     eng.append("_da_x_sa")
    df["_da_x_llm"] = da_known.fillna(0) * df["LLM_score"]; eng.append("_da_x_llm")
    df["_da_missing"]  = (df["DA_score"] == -1).astype(float);    eng.append("_da_missing")

    if "LLM_confidence" in df.columns:
        df["_llm_weighted"] = df["LLM_score"] * df["LLM_confidence"]
        eng.append("_llm_weighted")
        df["_conf_sq"] = df["LLM_confidence"] ** 2
        eng.append("_conf_sq")
        df["_llm_uncertainty"] = 1.0 - df["LLM_confidence"]
        eng.append("_llm_uncertainty")
        df["_sa_x_conf"] = df["SA_score"] * df["LLM_confidence"]
        eng.append("_sa_x_conf")
        df["_conf_weighted_disagreement"] = (
            (df["SA_score"] - df["LLM_score"]).abs() * df["LLM_confidence"]
        )
        eng.append("_conf_weighted_disagreement")
        print(f"[INFO] Dodano {len([e for e in eng if 'llm' in e or 'conf' in e])} "
              f"LLM_confidence interakcijskih featura (koriste ih SVI modeli).")

    return df, FEATURES + eng


# ---------------------------------------------------------------------------
# 3. DETEKCIJA ZA RUČNI PREGLED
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
    Označi rješenja za ručni pregled nastavnika.
    Vrijednosti pragova definirane su na vrhu skripte, u bloku
    "PRAGOVI KRITERIJA ZA RUČNI PREGLED (A–H)". Oznake kriterija odgovaraju
    oznakama u znanstvenom radu.

    Rješenje se označava ako zadovolji NAJMANJE `min_criteria` kriterija
    (MIN_CRITERIA; 1 = dovoljan je bilo koji).

    Vraća: (manual, reasons, n_criteria, criteria_met)
      manual        – bool Series: označeno za ručni pregled
      reasons       – opis zadovoljenih kriterija, SAMO za označena rješenja
      n_criteria    – broj zadovoljenih kriterija, za SVA rješenja
      criteria_met  – slova zadovoljenih kriterija (npr. "BF"), za SVA rješenja

    pred_col – stupac s out-of-fold predikcijom odabranog modela (za H).

    Kriteriji:
      A) |DA − SA| > A_DA_SA_DIFF        → dinamička i statička analiza se ne
                                            slažu (rezultat upita i struktura
                                            upita govore različito).
      B) |SA − LLM| > B_SA_LLM_DIFF      → statička analiza i LLM se ne slažu.
      C) |DA − LLM| > C_DA_LLM_DIFF      → dinamička analiza i LLM se ne slažu
                                            (u bilo kojem smjeru).
      D) DA < D_DA_BELOW                 → rezultat upita se (gotovo) ne poklapa
                                            s očekivanim; ne traži neslaganje
                                            s drugim signalom.
      E) SA > E_SA_ABOVE i LLM < E_LLM_BELOW
                                         → ekstremno SA–LLM neslaganje
                                            (trenutno isključen, E_LLM_BELOW = 0).
      F) LLM_confidence < F_CONF_BELOW   → LLM sam nesiguran u ocjenu.
      G) std(DA, SA, LLM) > G_SIGNAL_STD → tri ulazna signala se međusobno
                                            razilaze. Jedna mjera ukupnog
                                            neslaganja, za razliku od A, B i C
                                            koji gledaju po jedan par; zato s
                                            njima nije neovisan:
                                            σ² = (|DA−SA|² + |SA−LLM|² +
                                            |DA−LLM|²) / 9 (populacijska std,
                                            ddof=0). Koristi samo ulazne
                                            signale (ne modele ni Teacher_score),
                                            pa je primjenjiv u produkciji.
      H) H_PRED_LOW ≤ predikcija odabranog modela ≤ H_PRED_HIGH
                                         → model je dao "srednju" ocjenu jer nije
                                            mogao odlučiti između signala koji
                                            govore suprotno. Koristi samo OOF
                                            predikciju (ne Teacher_score).

    DA = -1 ("nepoznato") ne ulazi u A, C, D ni G.

    NAPOMENA: kriteriji A–G gledaju neslaganje među ulaznim signalima ili nisku
    LLM pouzdanost, a H samo predikciju modela. Kad se DA, SA i LLM jednoglasno
    i samouvjereno slože, a ipak su u krivu u odnosu na nastavnika, nijedan
    kriterij to ne može otkriti po definiciji (nema internog signala neslaganja).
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

    # Ispis stvarno korištenih pragova (da se uz svaki izlaz zna varijanta)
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
    print(f"       H: {onoff(pred is not None and H_PRED_LOW <= H_PRED_HIGH, f'{H_PRED_LOW:.2f} ≤ predikcija odabranog modela ≤ {H_PRED_HIGH:.2f}')}")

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
        # opis razloga samo za označena rješenja; slova kriterija za sva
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
# 4. MODELI – svih deset kandidata, svi na istom (confidence-aware) skupu featura
# ---------------------------------------------------------------------------

def build_candidates() -> dict:
    """Vrati dict svih modela. MLP i Ridge su u Pipeline sa StandardScalerom
    (osjetljivi na skalu); stablima/ansamblima skaliranje nije potrebno."""
    return {
        "dt3": DecisionTreeRegressor(max_depth=3, min_samples_leaf=3, random_state=42),
        "dt4": DecisionTreeRegressor(max_depth=4, min_samples_leaf=3, random_state=42),
        "dt5": DecisionTreeRegressor(max_depth=5, min_samples_leaf=3, random_state=42),
        "dt6": DecisionTreeRegressor(max_depth=6, min_samples_leaf=3, random_state=42),
        "rf": RandomForestRegressor(
            n_estimators=200, max_depth=5, random_state=42),
        "rf_deep": RandomForestRegressor(
            n_estimators=300, max_depth=8, random_state=42),
        "gb": GradientBoostingRegressor(
            n_estimators=300, max_depth=3, learning_rate=0.05,
            subsample=0.8, random_state=42),
        "gb_lr02": GradientBoostingRegressor(
            n_estimators=500, max_depth=3, learning_rate=0.02,
            subsample=0.8, random_state=42),
        "mlp": Pipeline([
            ("scaler", StandardScaler()),
            ("model", MLPRegressor(
                hidden_layer_sizes=(128, 64, 32),
                activation="relu",
                solver="adam",
                max_iter=2000,
                early_stopping=True,
                validation_fraction=0.1,
                n_iter_no_change=30,
                random_state=42,
                alpha=1e-3,
            )),
        ]),
        "ridge": Pipeline([
            ("scaler", StandardScaler()),
            ("model", Ridge(alpha=1.0)),
        ]),
    }


def selection_label(metric: str = None) -> str:
    metric = (metric or SELECTION_METRIC).lower()
    return "CV ICC(2,1)" if metric == "icc" else "CV RMSE"


def select_best(keys: list, cv_scores: dict, cv_icc: dict, metric: str = None) -> str:
    """Odaberi najbolji model među `keys` po SELECTION_METRIC.
    "icc":  najviši CV ICC(2,1), pri izjednačenju niži CV RMSE.
    "rmse": najniži CV RMSE, pri izjednačenju viši CV ICC(2,1)."""
    metric = (metric or SELECTION_METRIC).lower()
    if metric == "icc":
        return min(keys, key=lambda k: (-cv_icc[k]["icc"], cv_scores[k]))
    if metric == "rmse":
        return min(keys, key=lambda k: (cv_scores[k], -cv_icc[k]["icc"]))
    sys.exit(f"[GREŠKA] SELECTION_METRIC mora biti 'icc' ili 'rmse', a ne '{metric}'.")


def train_models(df: pd.DataFrame, all_features: list) -> tuple:
    """
    Evaluiraj svih deset modela 30-fold unakrsnom validacijom na istom skupu
    featura i pritom spremi out-of-fold (OOF) predikciju za SVAKO rješenje:
    svako rješenje predviđa model koji ga NIJE vidio u treniranju.

    Iz tih OOF predikcija računaju se OBA glavna pokazatelja, pa svaki model
    ima potpuno konzistentan par:
      - CV RMSE     = RMSE nad svih n OOF predikcija (pooled)
      - CV ICC(2,1) = ICC(2,1) nad tim istim OOF predikcijama

    Napomene:
      * Svi modeli koriste IDENTIČNE foldove (isti KFold, isti random_state).
      * OOF predikcije su odrezane na [0, 1] i zaokružene na 4 decimale,
        jednako kao ocjene koje sustav stvarno izdaje – metrike se računaju
        na točno onim vrijednostima koje se spremaju u scores.csv.
      * CV RMSE je "pooled" (jedan RMSE nad svim OOF predikcijama), a ne
        prosjek RMSE-a po foldovima. Samo tako je izravno usporediv s ICC-om,
        koji se po foldovima od ~n/30 rješenja ne može stabilno procijeniti.
        Prosjek po foldovima se ispisuje samo informativno.

    Vraća:
      - fitted_models : dict {key: model}  (trenirani na punom skupu – samo
                        za produkciju, važnost featura i crtanje stabla)
      - cv_scores     : dict {key: float}  CV RMSE (pooled OOF)
      - cv_icc        : dict {key: dict}   CV ICC(2,1) (icc, ci_lo, ci_hi, p)
      - oof_preds     : dict {key: np.ndarray duljine n}
      - fold_ids      : np.ndarray duljine n (1..N_SPLITS, fold u kojem je
                        rješenje bilo u testnom dijelu)
      - best_key      : str  (po SELECTION_METRIC: najviši CV ICC ili najniži CV RMSE)
    """
    X = df[all_features].fillna(0).values
    y = df[TARGET].values
    n_splits = N_SPLITS
    cv = GroupKFold(n_splits=n_splits) if GROUP_CV else KFold(n_splits=n_splits, shuffle=True, random_state=42)
    candidates = build_candidates()

    # Foldovi se generiraju JEDNOM i dijele među svim modelima
    splits = list(cv.split(X, groups=_groups(df)) if GROUP_CV else cv.split(X))
    fold_ids = np.zeros(len(y), dtype=int)
    for fold_no, (_, test_idx) in enumerate(splits, start=1):
        fold_ids[test_idx] = fold_no

    print(f"\n=== EVALUACIJA MODELA (CV={n_splits}-fold, {len(candidates)} kandidata, "
          f"out-of-fold predikcije) ===")
    cv_scores, cv_icc, oof_preds = {}, {}, {}
    for key in MODEL_KEYS:
        oof = np.full(len(y), np.nan)
        for train_idx, test_idx in splits:
            model = clone(candidates[key])
            model.fit(X[train_idx], y[train_idx])
            oof[test_idx] = model.predict(X[test_idx])
        assert not np.isnan(oof).any(), "Svako rješenje mora imati OOF predikciju"
        oof = np.clip(oof, 0, 1).round(4)

        rmse = calc_rmse(y, oof)
        icc  = calc_icc21(y, oof)
        fold_rmse = [calc_rmse(y[te], oof[te]) for _, te in splits]

        oof_preds[key] = oof
        cv_scores[key] = rmse
        cv_icc[key]    = icc

        label = MODEL_LABELS[key]
        bar   = "█" * max(1, int((1 - rmse) * 30))
        print(f"  {label:<30s}  CV RMSE = {rmse:.4f}  CV ICC(2,1) = {icc['icc']:.4f}  {bar}")
        print(f"  {'':<30s}  (prosjek RMSE po foldovima: {np.mean(fold_rmse):.4f} "
              f"± {np.std(fold_rmse, ddof=1):.4f})")

    best_key = select_best(MODEL_KEYS, cv_scores, cv_icc)
    print(f"\n  ✓ Pobjednički model ({selection_label()}): {MODEL_LABELS[best_key]}  "
          f"(CV RMSE = {cv_scores[best_key]:.4f}, "
          f"CV ICC(2,1) = {cv_icc[best_key]['icc']:.4f})")

    other = "rmse" if SELECTION_METRIC == "icc" else "icc"
    other_key = select_best(MODEL_KEYS, cv_scores, cv_icc, metric=other)
    if other_key != best_key:
        print(f"  [NAPOMENA] Po {selection_label(other)} najbolji bi bio "
              f"{MODEL_LABELS[other_key]} (CV RMSE = {cv_scores[other_key]:.4f}, "
              f"CV ICC(2,1) = {cv_icc[other_key]['icc']:.4f}). "
              f"Pobjednik se bira po {selection_label()}.")

    # Treniraj sve modele na punom skupu – SAMO kao produkcijske modele
    # (važnost featura, struktura stabla, stupci final_*). Ne ulaze u metrike.
    fitted = {}
    for key in MODEL_KEYS:
        model = candidates[key]
        model.fit(X, y)
        fitted[key] = model

    # Važnost featura – ispiši za sve modele koji je nativno podržavaju
    # (stabla i ansambli); MLP/Ridge nemaju feature_importances_.
    print("\n  Top-10 važnost featura po modelu (gdje je dostupno):")
    for key in MODEL_KEYS:
        model = fitted[key]
        if hasattr(model, "feature_importances_"):
            feat_imp = pd.Series(model.feature_importances_, index=all_features)
            top = feat_imp.sort_values(ascending=False).head(10)
            print(f"\n    -- {MODEL_LABELS[key]} --")
            for fname, imp in top.items():
                bar = "█" * int(imp * 40)
                print(f"      {fname:<35s}  {imp:.4f}  {bar}")

    return fitted, cv_scores, cv_icc, oof_preds, fold_ids, best_key


# ---------------------------------------------------------------------------
# 5. METRIKE: RMSE + ICC(2,1)
# ---------------------------------------------------------------------------

def calc_rmse(y_true, y_pred) -> float:
    return float(np.sqrt(((np.array(y_true) - np.array(y_pred)) ** 2).mean()))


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
    if v < 0:    return "Loš (neg.)"
    if v < 0.50: return "Loš"
    if v < 0.75: return "Umjeren"
    if v < 0.90: return "Dobar"
    return "Odličan"


def metrics_row(skupina: str, model_key: str, yt, yp) -> dict:
    yt, yp = np.array(yt, dtype=float), np.array(yp, dtype=float)
    label = MODEL_LABELS[model_key] if model_key in MODEL_LABELS else model_key
    if len(yt) < 4:
        return {"Skupina": skupina, "Model": label,
                "n": len(yt), "RMSE": None, "RMSE_pp": None,
                "ICC_21": None, "ICC_21_CI": None, "ICC_21_p": None,
                "ICC_21_interpret": "premalo podataka"}
    r   = calc_rmse(yt, yp)
    icc = calc_icc21(yt, yp)
    return {
        "Skupina":          skupina,
        "Model":            label,
        "n":                len(yt),
        "RMSE":             round(r, 4),
        "RMSE_pp":          round(r * 100, 2),
        "ICC_21":           icc["icc"],
        "ICC_21_CI":        f"[{icc['ci_lo']}, {icc['ci_hi']}]",
        "ICC_21_p":         icc["p"],
        "ICC_21_interpret": interpret_icc(icc["icc"]),
    }


# ---------------------------------------------------------------------------
# 6. SUMMARY TABLICA (svih deset modela)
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


def build_summary(df: pd.DataFrame) -> pd.DataFrame:
    """Sve metrike modela (RMSE i ICC(2,1), za sve skupine) računaju se iz
    out-of-fold predikcija (oof_*), dakle out-of-sample. Redak 'Sva rješenja'
    je upravo par CV RMSE + CV ICC(2,1) po kojem se modeli uspoređuju."""
    rows = []
    pred_cols = {k: f"{OOF_PREFIX}{k}" for k in MODEL_KEYS}

    def add_all_models(skupina, mask):
        sub = df[mask]
        for key in MODEL_KEYS:
            rows.append(metrics_row(skupina, key, sub[TARGET], sub[pred_cols[key]]))

    # Glavne skupine
    add_all_models("Sva rješenja",          pd.Series(True, index=df.index))
    if review_enabled(df):
        add_all_models("Automatski ocijenjeno", ~df["needs_manual_review"])
        add_all_models("Za ručni pregled",       df["needs_manual_review"])

    # Podskupine po razini pouzdanosti
    if "LLM_confidence" in df.columns:
        add_all_models("Visoka pouzdanost (≥0.75)",  df["LLM_confidence"] >= 0.75)
        add_all_models("Srednja pouzdanost (0.5–0.75)",
                       (df["LLM_confidence"] >= 0.50) & (df["LLM_confidence"] < 0.75))
        add_all_models("Niska pouzdanost (<0.50)",   df["LLM_confidence"] < 0.50)

    # Po taskovima
    if "tasksourceid" in df.columns:
        for tid in sorted(df["tasksourceid"].unique()):
            add_all_models(f"Task {tid}", df["tasksourceid"] == tid)

    # Separator + baseline (Teacher vs svaki pojedinačni feature)
    sep = {k: ("─── baseline ───" if k in ("Skupina", "Model") else "")
           for k in ["Skupina", "Model", "n", "RMSE", "RMSE_pp",
                     "ICC_21", "ICC_21_CI", "ICC_21_p", "ICC_21_interpret"]}
    rows.append(sep)

    for feat in FEATURES:
        valid = df[feat] != -1
        sub   = df[valid]
        r = calc_rmse(sub[TARGET].values, sub[feat].values)
        icc = calc_icc21(sub[TARGET].values, sub[feat].values)
        rows.append({
            "Skupina":          f"Teacher vs {feat}",
            "Model":            "—",
            "n":                len(sub),
            "RMSE":             round(r, 4),
            "RMSE_pp":          round(r * 100, 2),
            "ICC_21":           icc["icc"],
            "ICC_21_CI":        f"[{icc['ci_lo']}, {icc['ci_hi']}]",
            "ICC_21_p":         icc["p"],
            "ICC_21_interpret": interpret_icc(icc["icc"]),
        })

    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# 7. VIZUALIZACIJA
#    Svi paneli koriste out-of-fold (OOF) predikcije iz 30-fold CV-a.
#    Panel 1-2: detaljan prikaz NAJBOLJEG modela (scatter + distribucija grešaka)
#    Panel 3:   usporedba CV RMSE svih 10 modela
#    Panel 4:   usporedba CV ICC(2,1) svih 10 modela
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
                 cv_scores: dict, best_key: str, output_path: str,
                 model_keys: list = None, compare_label: str = "all models"):
    """
    Slika (a)–(d), sve iz out-of-fold (OOF) predikcija 30-fold CV-a:
      (a) OOF ocjena odabranog modela vs. ocjena nastavnika
      (b) distribucija OOF pogreške odabranog modela
      (c) RMSE i (d) ICC(2,1) svih modela iz model_keys
    model_keys   – modeli u panelima (c)/(d) (default: svi MODEL_KEYS; za DT izvoz DT_KEYS)
    compare_label – tekst u naslovima panela (c)/(d)
    """
    if model_keys is None:
        model_keys = MODEL_KEYS
    manual = df["needs_manual_review"].astype(bool) if review_enabled(df) else None
    best_col = f"{OOF_PREFIX}{best_key}"
    name = MODEL_LABELS[best_key]

    fig = plt.figure(figsize=(16, 12.5))
    gs = gridspec.GridSpec(2, 2, figure=fig, hspace=0.40, wspace=0.30)
    ax1, ax2 = fig.add_subplot(gs[0, 0]), fig.add_subplot(gs[0, 1])
    ax3, ax4 = fig.add_subplot(gs[1, 0]), fig.add_subplot(gs[1, 1])

    scatter_panel(ax1, df, manual, best_col, f"Out-of-fold score vs. teacher \u2014 {name}",
                  "Hybrid score, out-of-fold (%)")
    error_panel(ax2, df, manual, best_col, f"Out-of-fold error \u2014 {name}",
                "Out-of-fold error (hybrid \u2212 teacher, pp)")

    labels = [MODEL_LABELS[k] for k in model_keys]
    colors = [MODEL_COLORS[k] for k in model_keys]
    bold = [k == best_key for k in model_keys]
    rmse_panel(ax3, labels, [cv_scores[k] for k in model_keys], colors, bold,
               f"RMSE \u2014 {compare_label}", 45)
    icc_rows = summary[summary["Skupina"] == "Sva rješenja"]
    icc_vals = []
    for k in model_keys:
        row = icc_rows[icc_rows["Model"] == MODEL_LABELS[k]]
        icc_vals.append(float(row.iloc[0]["ICC_21"]) if len(row) and row.iloc[0]["ICC_21"] is not None else 0.0)
    icc_panel(ax4, labels, icc_vals, colors, bold, f"ICC(2,1) \u2014 {compare_label}", 45)

    add_panel_labels(fig, [ax1, ax2, ax3, ax4])
    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Graf spremljen: {output_path}")
    plt.close()


def plot_decision_tree_svg(model: DecisionTreeRegressor, feature_names: list,
                           model_label: str, output_path: str):
    """
    Vizualizira strukturu naučenog Decision Tree modela i sprema kao SVG.
    Svaki unutarnji čvor eksplicitno piše 'IF <feature> ≤ <prag>?', s
    granama označenim TRUE/FALSE; svaki list piše 'THEN pred ≈ <vrijednost>'.
    Listovi su obojeni prema predviđenoj ocjeni (crveno=nisko, zeleno=visoko)
    radi bržeg intuitivnog čitanja.
    """
    tree_ = model.tree_
    max_depth = model.get_depth()
    n_leaves = model.get_n_leaves()
    cmap = plt.get_cmap("RdYlGn")

    # ── 1) Layout: dodijeli svakom listu redoslijedni x, unutarnjim čvorovima
    #     x = prosjek djece (klasični "tidy tree" raspored) ──────────────────
    counter = {"x": 0}

    def layout(node_id, depth):
        left  = tree_.children_left[node_id]
        right = tree_.children_right[node_id]
        if left == -1:  # list (sklearn: -1 = TREE_LEAF)
            x = counter["x"]
            counter["x"] += 1
            return {"id": node_id, "x": x, "depth": depth, "left": None, "right": None}
        l = layout(left, depth + 1)
        r = layout(right, depth + 1)
        x = (l["x"] + r["x"]) / 2
        return {"id": node_id, "x": x, "depth": depth, "left": l, "right": r}

    root = layout(0, 0)

    # ── 2) Tekst čvora: IF/THEN formulacija ─────────────────────────────────
    def node_text_and_value(node_id):
        n_samples = tree_.n_node_samples[node_id]
        value = float(tree_.value[node_id][0][0])
        if tree_.children_left[node_id] == -1:
            return f"THEN\npred ≈ {value:.3f}\n(n={n_samples})", value
        feat = feature_names[tree_.feature[node_id]]
        # dugi nazivi featura (npr. inženjerirani featuri s dugim imenima)
        # prelamaju se u više redaka da ostanu unutar kutije čvora
        feat_wrapped = textwrap.fill(feat, width=10, break_long_words=True)
        thr = tree_.threshold[node_id]
        return f"IF {feat_wrapped}\n≤ {thr:.3f} ?\n(n={n_samples})", value

    # ── 3) Crtanje ───────────────────────────────────────────────────────────
    # Fontovi povećani za 20%; kutije/razmak skalirani isto toliko da tekst
    # i dalje stane unutar kutije i grane se ne preklapaju.
    TS = 1.2
    node_fs  = 8   * TS
    edge_fs  = 7.5 * TS
    title_fs = 12  * TS

    fig_w = max(16, n_leaves * 2.3 * TS)
    fig_h = max(8, (max_depth + 1) * 2.6 * TS)
    fig, ax = plt.subplots(figsize=(fig_w, fig_h))

    box_w, box_h = 1.0 * TS, 1.15 * TS
    x_scale, y_scale = 1.7 * TS, 2.2 * TS

    def draw(node):
        x = node["x"] * x_scale
        y = -node["depth"] * y_scale
        text, value = node_text_and_value(node["id"])
        is_leaf = node["left"] is None
        color = cmap(float(np.clip(value, 0, 1))) if is_leaf else "#e5e7eb"

        box = FancyBboxPatch(
            (x - box_w / 2, y - box_h / 2), box_w, box_h,
            boxstyle="round,pad=0.04,rounding_size=0.10",
            linewidth=1.1, edgecolor="black", facecolor=color, zorder=2,
        )
        ax.add_patch(box)
        ax.text(x, y, text, ha="center", va="center", fontsize=node_fs,
                fontweight="bold" if is_leaf else "normal", zorder=3)

        for child, edge_label in ((node["left"], "TRUE"), (node["right"], "FALSE")):
            if child is None:
                continue
            cx = child["x"] * x_scale
            cy = -child["depth"] * y_scale
            ax.plot([x, cx], [y - box_h / 2, cy + box_h / 2],
                    color="#6b7280", lw=1.1, zorder=1)
            mx, my = (x + cx) / 2, (y - box_h / 2 + cy + box_h / 2) / 2
            ax.text(mx, my, edge_label, fontsize=edge_fs, color="#374151",
                    ha="center", va="center", zorder=3,
                    bbox=dict(boxstyle="round,pad=0.15", fc="white",
                             ec="#9ca3af", lw=0.5, alpha=0.9))
            draw(child)

    draw(root)

    ax.set_xlim(-1, max(n_leaves, 1) * x_scale)
    ax.set_ylim(-(max_depth + 1) * y_scale + 0.5, 1.2)
    ax.axis("off")
    ax.set_title(
        f"Tree structure — {model_label} (depth={max_depth}, leaves={n_leaves})\n"
        f"IF = branching condition (TRUE/FALSE branch)  •  THEN = predicted score at leaf "
        f"(color: red=low, green=high)",
        fontsize=title_fs, fontweight="bold",
    )
    plt.savefig(output_path, format="svg", bbox_inches="tight")
    print(f"[INFO] Vizualizacija stabla spremljena: {output_path}")
    plt.close()


def diagnostic_large_errors(df: pd.DataFrame, pred_col: str,
                            model_label: str, threshold: float) -> tuple:
    """
    DIJAGNOSTIKA (nije kriterij): usporedi out-of-fold predikciju s ocjenom
    nastavnika i izdvoji "velika odstupanja" (|predikcija − nastavnik| >
    threshold). Budući da koristi ocjenu nastavnika, rezultat se NE smije
    koristiti za označavanje ni za metrike – samo za naknadnu analizu.

    Vraća: (err, large, lines)
      err    – predikcija − nastavnik (s predznakom), za sva rješenja
      large  – bool: |err| > threshold
      lines  – retci odjeljka za report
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

    show =[c for c in ["tasksourceid", "idtograde"] if c in df.columns]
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


def export_single_model_outputs(df: pd.DataFrame, summary: pd.DataFrame,
                                cv_scores: dict, model_key: str,
                                output_prefix: str, manual_flag: pd.Series,
                                compare_keys: list, compare_label: str,
                                no_plot: bool = False):
    """
    Generira ISTI set izlaza (scores.csv, summary.csv, report.txt, plot.svg)
    kao glavni izvoz, ali fokusiran na jedan odabrani model (model_key).
    Paneli 3/4 na grafu uspoređuju modele iz compare_keys (npr. samo DT dubine),
    s naznačenim pobjednikom unutar te skupine.
    """
    label = MODEL_LABELS[model_key]
    oof_col  = f"{OOF_PREFIX}{model_key}"    # out-of-fold → metrike
    full_col = f"{FULL_PREFIX}{model_key}"   # model na punom skupu → produkcija

    print(f"\n{'='*70}\n IZVOZ ZA ODABRANI MODEL: {label}\n{'='*70}")

    # Summary filtriran na taj model + baseline retke (Model == '—')
    model_summary = summary[(summary["Model"] == label) | (summary["Model"] == "—")].copy()

    # Scores – iste kolone kao glavni izvoz, ali predikcija samo odabranog modela
    id_cols  = [c for c in ["tasksourceid", "idtograde"] if c in df.columns]
    conf_col = ["LLM_confidence"] if "LLM_confidence" in df.columns else []
    score_cols = (id_cols + FEATURES + conf_col + [TARGET, "cv_fold", oof_col, full_col]
                 + REVIEW_COLS)
    score_cols = list(dict.fromkeys(c for c in score_cols if c in df.columns))

    # Dijagnostika za OVAJ model (ne mijenja zajednički df ni oznake)
    diag_thr = df.attrs.get("diag_threshold", DIAG_ERROR_ABOVE)
    m_err, m_large, diag_lines = diagnostic_large_errors(df, oof_col, label, diag_thr)
    scores_out = df[score_cols].copy()
    scores_out["oof_error"]   = m_err
    scores_out["large_error"] = m_large

    scores_path  = f"{output_prefix}_scores.csv"
    summary_path = f"{output_prefix}_summary.csv"
    scores_out.to_csv(scores_path, sep=";", decimal=",", index=False)
    model_summary.to_csv(summary_path, sep=";", decimal=",", index=False)
    print(f"[INFO] Scores  → {scores_path}")
    print(f"[INFO] Summary → {summary_path}")

    if not no_plot:
        plot_path = f"{output_prefix}_plot.svg"
        plot_results(df, summary, cv_scores, model_key, plot_path,
                    model_keys=compare_keys, compare_label=compare_label.lower())

    row = model_summary[model_summary["Skupina"] == "Sva rješenja"]
    report_lines = [
        "=" * 70,
        f" SAŽETAK – {label}",
        f" (najbolji unutar svoje skupine po {selection_label()})",
        "=" * 70,
    ]
    if len(row):
        r = row.iloc[0]
        report_lines += [
            f"  (oba pokazatelja iz istih out-of-fold predikcija, {N_SPLITS}-fold CV)",
            f"  CV RMSE:      {cv_scores[model_key]:.4f}  ({cv_scores[model_key]*100:.2f} pp)",
            f"  CV ICC(2,1):  {r['ICC_21']}  {r['ICC_21_CI']}  → {r['ICC_21_interpret']}",
        ]
    report_lines += ["", review_report_line(df), ""]

    if "LLM_confidence" in df.columns:
        conf_rows = model_summary[
            model_summary["Skupina"].str.startswith(
                ("Visoka pouzdanost", "Srednja pouzdanost", "Niska pouzdanost"), na=False
            )
        ]
        report_lines += [
            "─" * 70,
            f" CV ICC(2,1) PO RAZINI POUZDANOSTI ({label})",
            "─" * 70,
        ]
        for _, r in conf_rows.iterrows():
            if r["ICC_21"] is not None:
                report_lines.append(
                    f"  {r['Skupina']:<35s}  ICC={r['ICC_21']}  "
                    f"RMSE={r['RMSE']}  → {r['ICC_21_interpret']}"
                )
        report_lines.append("")

    report_lines += diag_lines

    report_lines += [
        "=" * 70,
        f" SUMMARY TABLICA – {label}",
        "=" * 70,
        model_summary.to_string(index=False),
    ]

    report = "\n".join(report_lines)
    print("\n" + report)

    report_path = f"{output_prefix}_report.txt"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print(f"[INFO] Report  → {report_path}")


# ---------------------------------------------------------------------------
# MAIN
# ---------------------------------------------------------------------------

def parse_args():
    p = argparse.ArgumentParser(description="SQL Grader – usporedba 10 modela (confidence-aware)")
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
                   help="Kriterij G: std(DA, SA, LLM) > prag (zadano: G_SIGNAL_STD).")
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
    p.add_argument("--group-cv", action="store_true",
                   help="Analiza osjetljivosti: GroupKFold po zadatku (idtask) umjesto KFold po rješenjima.")
    return p.parse_args()


def main():
    args = parse_args()
    global GROUP_CV
    GROUP_CV = args.group_cv
    if GROUP_CV:
        print('[GROUP-CV] GroupKFold po zadatku (idtask) umjesto KFold po rješenjima')
    if not args.manual_review and NO_REVIEW_SUBDIR:
        out_dir, out_name = os.path.split(args.output)
        args.output = os.path.join(out_dir, NO_REVIEW_SUBDIR, out_name)
    os.makedirs(os.path.dirname(args.output) or ".", exist_ok=True)

    print("=" * 70)
    print(" SQL GRADER – Usporedba svih modela (confidence-aware featuri)")
    print(f" Ručni pregled: {'UKLJUČEN – traže se i označavaju sumnjiva rješenja' if args.manual_review else 'ISKLJUČEN – sumnjiva rješenja se ne traže ni ne označavaju'}")
    print("=" * 70)

    df               = load_and_prepare(args.input)
    df.attrs["manual_review"] = bool(args.manual_review)
    df, all_features = engineer_features(df)

    fitted, cv_scores, cv_icc, oof_preds, fold_ids, best_key = \
        train_models(df, all_features)

    # Out-of-fold predikcije (svako rješenje predvidio je model koji ga NIJE
    # vidio u treniranju) → jedini izvor za RMSE, ICC(2,1), summary i grafove.
    df["cv_fold"] = fold_ids
    for key in MODEL_KEYS:
        df[f"{OOF_PREFIX}{key}"] = oof_preds[key]
    df["oof_score"] = df[f"{OOF_PREFIX}{best_key}"]

    # Predikcije modela treniranih na punom skupu (in-sample). Zadržane su
    # samo kao izlaz "produkcijskog" modela i radi kompatibilnosti s downstream
    # kodom; NE koriste se ni za jednu metriku ni za usporedbu modela.
    X_full = df[all_features].fillna(0).values
    for key in MODEL_KEYS:
        col = f"{FULL_PREFIX}{key}"
        df[col] = np.clip(fitted[key].predict(X_full), 0, 1).round(4)
    df["final_score"] = df[f"{FULL_PREFIX}{best_key}"]

    # flag_manual() ide TEK SAD (nakon CV-a) jer kriterij H treba out-of-fold
    # predikciju odabranog modela. Tako flag ne ovisi o modelu koji je vidio
    # ocjenu nastavnika za to rješenje, pa su i metrike po skupinama
    # "Automatski ocijenjeno" / "Za ručni pregled" doista out-of-sample.
    if args.manual_review:
        manual_flag, reasons, n_criteria, criteria_met = flag_manual(
            df,
            sa_llm_threshold=args.sa_llm_threshold,
            confidence_threshold=args.confidence_threshold,
            signal_std_threshold=args.signal_std_threshold,
            min_criteria=args.min_criteria,
            pred_col="oof_score")
        df.attrs["min_criteria"]  = max(1, int(args.min_criteria))
        df["signal_std"]          = signal_std(df).round(4)   # std(DA, SA, LLM) – kriterij G
        df["n_criteria"]          = n_criteria     # broj zadovoljenih kriterija (sva rješenja)
        df["criteria_met"]        = criteria_met   # slova zadovoljenih kriterija, npr. "BF"
        df["needs_manual_review"] = manual_flag
        df["manual_reason"]       = reasons
    else:
        # Kriteriji A–H se ne računaju; nijedno rješenje nije označeno.
        manual_flag = pd.Series(False, index=df.index)
        print("[INFO] Ručni pregled isključen – kriteriji A–H se ne računaju.")

    summary = build_summary(df)

    # Dijagnostika: velika odstupanja od ocjene nastavnika (pobjednički model).
    # Računa se NAKON označavanja i summary tablice i ne utječe ni na jedno.
    df.attrs["diag_threshold"] = float(args.diag_threshold)
    diag_err, diag_large, diag_lines = diagnostic_large_errors(
        df, "oof_score", MODEL_LABELS[best_key], args.diag_threshold)
    df["oof_error"]   = diag_err     # oof_score − Teacher_score
    df["large_error"] = diag_large   # |oof_error| > DIAG_ERROR_ABOVE

    print(f"\n=== PAIRED BOOTSTRAP ICC(2,1) ({args.n_boot:,} ponavljanja) ===")
    boot_df, boot_lines = bootstrap_icc_diff(
        df, "oof_score", MODEL_LABELS[best_key], n_boot=args.n_boot)

    print("\n=== SUMMARY TABLICA ===\n")
    print(summary.to_string(index=False))

    # Spremi datoteke
    id_cols   = [c for c in ["tasksourceid", "idtograde"] if c in df.columns]
    conf_col  = ["LLM_confidence"] if "LLM_confidence" in df.columns else []
    oof_out   = [f"{OOF_PREFIX}{k}" for k in MODEL_KEYS] + ["oof_score"]
    pred_out  = [f"{FULL_PREFIX}{k}" for k in MODEL_KEYS] + ["final_score"]
    score_cols = (id_cols + FEATURES + conf_col + [TARGET, "cv_fold"]
                  + oof_out + pred_out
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
        plot_results(df, summary, cv_scores, best_key, plot_path)

    # ── Sažetak ────────────────────────────────────────────────────────────
    report_lines = [
        "=" * 70,
        " SAŽETAK – USPOREDBA SVIH MODELA",
        f" (CV RMSE i CV ICC(2,1) iz istih out-of-fold predikcija, {N_SPLITS}-fold CV)",
        f" Pobjednik odabran po: {selection_label()}",
        "=" * 70,
    ]
    for key in MODEL_KEYS:
        row = summary[(summary["Skupina"] == "Sva rješenja") &
                      (summary["Model"] == MODEL_LABELS[key])]
        star = " ★ POBJEDNIK" if key == best_key else ""
        if len(row):
            r = row.iloc[0]
            report_lines.append(
                f"  {MODEL_LABELS[key]:<30s}{star}\n"
                f"    CV RMSE:      {cv_scores[key]:.4f}  ({cv_scores[key]*100:.2f} pp)\n"
                f"    CV ICC(2,1):  {r['ICC_21']}  {r['ICC_21_CI']}  → {r['ICC_21_interpret']}"
            )
    report_lines += ["", review_report_line(df), ""]

    if "LLM_confidence" in df.columns:
        conf_rows = summary[
            summary["Skupina"].str.startswith(
                ("Visoka pouzdanost", "Srednja pouzdanost", "Niska pouzdanost")
            ) & (summary["Model"] == MODEL_LABELS[best_key])
        ]
        report_lines += [
            "─" * 70,
            f" CV ICC(2,1) PO RAZINI POUZDANOSTI ({MODEL_LABELS[best_key]})",
            "─" * 70,
        ]
        for _, r in conf_rows.iterrows():
            if r["ICC_21"] is not None:
                report_lines.append(
                    f"  {r['Skupina']:<35s}  ICC={r['ICC_21']}  "
                    f"RMSE={r['RMSE']}  → {r['ICC_21_interpret']}"
                )
        report_lines.append("")

    report_lines += boot_lines
    report_lines += diag_lines

    report_lines += [
        "=" * 70,
        " SUMMARY TABLICA (metrike modela iz out-of-fold predikcija)",
        "=" * 70,
        summary.to_string(index=False),
    ]

    report = "\n".join(report_lines)
    print("\n" + report)

    report_path = f"{args.output}_report.txt"
    with open(report_path, "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print(f"\n[INFO] Report  → {report_path}")

    # ── Zaseban izvoz za NAJBOLJI Decision Tree (dt3–dt6) ───────────────────
    best_dt_key = select_best(DT_KEYS, cv_scores, cv_icc)
    print(f"\n[INFO] Najbolji Decision Tree ({selection_label()}): {MODEL_LABELS[best_dt_key]} "
          f"(CV RMSE = {cv_scores[best_dt_key]:.4f}, "
          f"CV ICC(2,1) = {cv_icc[best_dt_key]['icc']:.4f})")

    # Combined/Best Decision Tree je podfolder unutar istog foldera
    # u kojem se sprema i glavni ("univerzalno najbolji") izvoz
    combined_dir = os.path.dirname(args.output) or "."
    dt_dir = os.path.join(combined_dir, "Best Decision Tree")
    os.makedirs(dt_dir, exist_ok=True)
    dt_output_prefix = os.path.join(dt_dir, "summary")

    export_single_model_outputs(
        df, summary, cv_scores, best_dt_key,
        output_prefix=dt_output_prefix,
        manual_flag=manual_flag,
        compare_keys=DT_KEYS,
        compare_label="Decision Tree configurations",
        no_plot=args.no_plot,
    )

    if not args.no_plot:
        tree_plot_path = f"{dt_output_prefix}_tree_structure.svg"
        plot_decision_tree_svg(
            fitted[best_dt_key], all_features,
            MODEL_LABELS[best_dt_key], tree_plot_path,
        )


if __name__ == "__main__":
    main()