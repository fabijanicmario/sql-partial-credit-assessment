import pandas as pd
import numpy as np
import os
import pingouin as pg
from itertools import combinations

# ======================================================
# PATHS
# ======================================================
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

input_csv = os.path.join(os.environ.get("SPC_WORKDIR", "."), "data", "Random_100_graded - experts comparison.csv")
input_csv = os.path.normpath(input_csv)
print("Koristim CSV:", input_csv)

output_folder = os.path.join(os.environ.get("SPC_WORKDIR", "."), "output")
os.makedirs(output_folder, exist_ok=True)

output_txt = os.path.join(output_folder, "ICC_all_pairs_experts.txt")

# ======================================================
# LOAD DATA
# ======================================================
df = pd.read_csv(input_csv, sep=';', decimal=',')

# ======================================================
# RATERS (AUTOMATSKI)
# ======================================================
raters = [
    "Teacher_prcnt",
    "Teacher_gs_run_6",
    "Teacher_1",
    "Teacher_1tg",
    "Teacher_2",
    "ChatGPT_prcnt",
    "Claude_prcnt"
]

# uzmi samo postojeće stupce
raters = [r for r in raters if r in df.columns]

# numeric konverzija
for col in raters + ['tasksourceid']:
    df[col] = pd.to_numeric(df[col], errors='coerce')

# ======================================================
# ROBUSNA ICC FUNKCIJA
# ======================================================
def izracunaj_icc(v1, v2):
    try:
        # makni NaN parove
        temp = pd.DataFrame({'r1': v1, 'r2': v2}).dropna()

        if len(temp) < 2:
            return np.nan

        # nema varijacije → ICC nema smisla
        if temp.nunique().sum() <= 2:
            return np.nan

        melted = temp.melt(var_name='rater', value_name='score', ignore_index=False)
        melted = melted.reset_index().rename(columns={'index': 'task'})

        icc = pg.intraclass_corr(
            data=melted,
            targets='task',
            raters='rater',
            ratings='score'
        )

        val = icc.loc[icc['Type'] == 'ICC2', 'ICC'].values
        return val[0] if len(val) > 0 else np.nan

    except Exception:
        return np.nan

def izracunaj_rmse(v1, v2):
    try:
        temp = pd.DataFrame({'r1': v1, 'r2': v2}).dropna()

        if len(temp) < 1:
            return np.nan

        return np.sqrt(np.mean((temp['r1'] - temp['r2'])**2))

    except Exception:
        return np.nan

# ======================================================
# ALL PAIRS
# ======================================================
pairs = list(combinations(raters, 2))
print(f"Ukupno parova: {len(pairs)}")

# ======================================================
# ICC – SVI PODACI
# ======================================================
rez_all = []

for c1, c2 in pairs:
    sub = df[[c1, c2]].dropna()

    icc_val = izracunaj_icc(sub[c1], sub[c2])
    rmse_val = izracunaj_rmse(sub[c1], sub[c2])

    rez_all.append({
        "kombinacija": f"{c1} vs {c2}",
        "N": len(sub),
        "ICC2_1": icc_val,
        "RMSE": rmse_val
    })

rez_all = pd.DataFrame(rez_all).sort_values(by="ICC2_1", ascending=False)

# ======================================================
# ICC – PO TASKSOURCEID
# ======================================================
rez_list = []

for task_id, grupa in df.groupby('tasksourceid'):
    zapis = {
        "tasksourceid": task_id,
        "broj_zapisa": len(grupa)
    }

    for c1, c2 in pairs:
        sub = grupa[[c1, c2]].dropna()

        icc_val = izracunaj_icc(sub[c1], sub[c2])
        rmse_val = izracunaj_rmse(sub[c1], sub[c2])

        zapis[f"{c1} vs {c2} (ICC)"] = icc_val
        zapis[f"{c1} vs {c2} (RMSE)"] = rmse_val

    rez_list.append(zapis)

rez_by_task = pd.DataFrame(rez_list)

# ======================================================
# TXT OUTPUT
# ======================================================
with open(output_txt, 'w', encoding='utf-8-sig') as f:

    f.write("=== ICC(2,1) — SVE KOMBINACIJE OCJENJIVAČA ===\n\n")

    f.write("=== SKUPNO ===\n\n")
    f.write(rez_all.to_string(index=False, float_format=lambda x: f"{x:.4f}"))

    f.write("\n\n=== PO TASKSOURCEID ===\n\n")
    f.write(rez_by_task.to_string(index=False, float_format=lambda x: f"{x:.4f}"))

    f.write("\n\n=== LEGENDA ===\n")
    f.write("ICC ≤ 0                → Nema slaganja\n")
    f.write("0 < ICC < 0.5          → Slabo\n")
    f.write("0.5 ≤ ICC < 0.75       → Umjereno\n")
    f.write("0.75 ≤ ICC < 0.9       → Dobro\n")
    f.write("ICC ≥ 0.9              → Izvrsno\n")

    f.write("RMSE → Prosječna kvadratna pogreška (manje = bolje)\n")

# ======================================================
# PRINT
# ======================================================
print("\n✅ GOTOVO")
print(f"📁 Output: {output_txt}\n")

print("=== TOP SLAGANJA ===")
print(rez_all.head(10))

print("\n=== NAJLOŠIJA SLAGANJA ===")
print(rez_all.tail(10))

teacher = "Teacher_prcnt"

ranking = []

for r in raters:
    if r == teacher:
        continue

    sub = df[[teacher, r]].dropna()

    if len(sub) < 2:
        continue

    icc_val = izracunaj_icc(sub[teacher], sub[r])
    rmse = np.sqrt(np.mean((sub[teacher] - sub[r])**2))
    bias = np.mean(sub[r] - sub[teacher])

    ranking.append({
        "model": r,
        "N": len(sub),
        "ICC": icc_val,
        "RMSE": rmse,
        "Bias": bias
    })

ranking_df = pd.DataFrame(ranking).sort_values(by="ICC", ascending=False)

print("\n=== RANKING PREMA TEACHERU ===")
print(ranking_df)


# Heatmap

import matplotlib.pyplot as plt
import numpy as np

matrix = pd.DataFrame(index=raters, columns=raters, dtype=float)

for r1 in raters:
    for r2 in raters:
        if r1 == r2:
            matrix.loc[r1, r2] = 1.0
        else:
            sub = df[[r1, r2]].dropna()
            matrix.loc[r1, r2] = izracunaj_icc(sub[r1], sub[r2])

# 🔄 OKRENI STUPCE → dijagonala ide u suprotnom smjeru
matrix_plot = matrix[raters[::-1]]

plt.figure(figsize=(10, 8))

# 🎨 crveno (loše) → zeleno (dobro)
im = plt.imshow(matrix_plot, vmin=0, vmax=1, cmap='RdYlGn')

plt.xticks(range(len(raters)), raters[::-1], rotation=45, ha='right')
plt.yticks(range(len(raters)), raters)

# vrijednosti u ćelijama
for i in range(len(raters)):
    for j in range(len(raters)):
        val = matrix_plot.iloc[i, j]
        if not np.isnan(val):
            plt.text(j, i, f"{val:.2f}", ha='center', va='center', fontsize=8)

plt.title("ICC Heatmap (crveno = loše, zeleno = dobro)")
plt.colorbar(im)

plt.tight_layout()

heatmap_path = os.path.join(output_folder, "ICC_heatmap.png")
plt.savefig(heatmap_path, dpi=300)
plt.close()

print(f"\n📊 Heatmap spremljen: {heatmap_path}")


# Bias

bias_list = []

for r1, r2 in pairs:
    sub = df[[r1, r2]].dropna()

    if len(sub) < 2:
        continue

    bias = np.mean(sub[r2] - sub[r1])

    bias_list.append({
        "pair": f"{r1} → {r2}",
        "bias": bias
    })

bias_df = pd.DataFrame(bias_list).sort_values(by="bias")

print("\n=== NAJSTROŽI → NAJBLAŽI ===")
print(bias_df.head(10))

print("\n=== NAJBLAŽI → NAJSTROŽI ===")
print(bias_df.tail(10))

