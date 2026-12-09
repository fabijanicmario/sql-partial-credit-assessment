import pandas as pd
import numpy as np
import matplotlib.pyplot as plt
import os
from matplotlib.lines import Line2D

plt.rcParams['font.family'] = 'DejaVu Sans'

# =========================================================
# BASE DIR
# =========================================================
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# =========================================================
# INPUT CSV
# =========================================================
input_csv = os.path.join(os.environ.get("SPC_WORKDIR", "."), "data", "Random_100_graded - experts comparison.csv")
input_csv = os.path.normpath(input_csv)
print("Koristim CSV:", input_csv)

# =========================================================
# OUTPUT
# =========================================================
output_folder = os.path.join(os.environ.get("SPC_WORKDIR", "."), "output/Paired slope/Po ocjenjivacima - NEW/")
os.makedirs(output_folder, exist_ok=True)

# =========================================================
# LOAD DATA
# =========================================================
df = pd.read_csv(input_csv, sep=';', decimal=',')

# =========================================================
# RATERS
# =========================================================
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
for col in raters:
    df[col] = pd.to_numeric(df[col], errors='coerce')

# =========================================================
# DISPLAY NAME MAPPING (all labels shown in plots/filenames in English)
# =========================================================
display_names = {
    "Teacher_prcnt": "Teacher",
    "Teacher_gs_run_6": "Grader",
    "Teacher_1": "Teacher_1",
    "Teacher_1tg": "Teacher_1tg",
    "Teacher_2": "Teacher_2",
    "ChatGPT_prcnt": "ChatGPT",
    "Claude_prcnt": "Claude",
}

def display_label(col):
    return display_names.get(col, col.replace("_prcnt", ""))

# =========================================================
# PAIRS TO MERGE INTO ONE COMBINED FIGURE
# (Teacher_1 = Teacher_1, Teacher_1tg = Teacher_1tg, Teacher_2 = Teacher_2)
# Order requested: Teacher_1 vs Teacher_2 | Teacher_1tg vs Teacher_2 | Teacher_1 vs Teacher_1tg
# =========================================================
combined_pairs_order = [
    ("Teacher_1", "Teacher_2"),   # Teacher_1 vs Teacher_2
    ("Teacher_1tg", "Teacher_2"),   # Teacher_1tg vs Teacher_2
    ("Teacher_1", "Teacher_1tg"),   # Teacher_1 vs Teacher_1tg
]
combined_pairs_order = [p for p in combined_pairs_order if p[0] in raters and p[1] in raters]
combined_pairs_set = {frozenset(p) for p in combined_pairs_order}

# =========================================================
# GENERATE ALL PAIRS (excluding the three merged into the combined figure)
# =========================================================
pairs = []
labels_list = []

for i in range(len(raters)):
    for j in range(i + 1, len(raters)):
        pair = (raters[i], raters[j])
        if frozenset(pair) in combined_pairs_set:
            continue
        pairs.append(pair)
        labels_list.append((
            display_label(raters[i]),
            display_label(raters[j])
        ))

print(f"Ukupno kombinacija (pojedinačni grafovi): {len(pairs)}")

# =========================================================
# SHARED LEGEND ELEMENTS
# =========================================================
threshold = 0.2

legend_elements = [
    Line2D([0], [0], color='forestgreen', lw=2, label='|Delta| > 0.2 (Increase)'),
    Line2D([0], [0], color='firebrick', lw=2, label='|Delta| > 0.2 (Decrease)'),
    Line2D([0], [0], color='gray', lw=2, label='|Delta| <= 0.2')
]

# =========================================================
# DRAW A SINGLE PAIR ONTO A GIVEN AXIS (no legend, no save)
# =========================================================
def draw_pair_on_ax(ax, df_plot, pair, labels, show_ylabel=True, min_n=2, fontsize_scale=1.0, show_n_in_title=True):
    title_fs = 12 * fontsize_scale
    label_fs = 11 * fontsize_scale
    tick_fs = 10 * fontsize_scale

    sub = df_plot[[pair[0], pair[1]]].dropna()
    n = len(sub)

    if n < min_n:
        title = f'{labels[0]} vs {labels[1]}'
        title += f' (N={n})' if show_n_in_title else ''
        ax.set_title(title + ' - insufficient data', fontsize=title_fs)
        return n

    x_base = np.array([0, 1])

    for _, row in sub.iterrows():
        x = x_base + np.random.uniform(-0.05, 0.05, 2)

        y = np.array([row[pair[0]], row[pair[1]]], dtype=float)
        y += np.random.uniform(-0.01, 0.01, 2)
        y = np.clip(y, 0, 1)

        diff = y[1] - y[0]

        if abs(diff) > threshold:
            color = 'forestgreen' if diff > 0 else 'firebrick'
            alpha = 0.8
            lw = 1.5
        else:
            color = 'gray'
            alpha = 0.35
            lw = 1.0

        ax.plot(x, y, color=color, alpha=alpha, linewidth=lw)
        ax.scatter(x, y, color='steelblue', s=30, alpha=0.7)

    ax.set_xticks([0, 1])
    ax.set_xticklabels(labels, fontsize=tick_fs)
    if show_ylabel:
        ax.set_ylabel('Score (0-1)', fontsize=label_fs)
    ax.set_ylim(-0.02, 1.02)
    title = f'{labels[0]} vs {labels[1]}'
    if show_n_in_title:
        title += f' (N={n})'
    ax.set_title(title, fontsize=title_fs)
    ax.tick_params(axis='y', labelsize=tick_fs)
    ax.grid(axis='y')

    return n

# =========================================================
# PLOT FUNCTION FOR A SINGLE, STANDALONE PAIR (ROBUST)
# =========================================================
def paired_slope_plot(df_plot, pair, labels, filename, min_n=2):
    try:
        fig, ax = plt.subplots(figsize=(7, 5))

        n = draw_pair_on_ax(ax, df_plot, pair, labels, show_ylabel=True, min_n=min_n)

        if n < min_n:
            plt.close(fig)
            return False

        # legend placed below the plot so it never covers the data
        ax.legend(
            handles=legend_elements,
            loc='upper center',
            bbox_to_anchor=(0.5, -0.13),
            ncol=3,
            borderaxespad=0.
        )

        fig.tight_layout()
        fig.savefig(filename, format='svg', bbox_inches='tight')
        plt.close(fig)

        return True

    except Exception as e:
        print(f"❌ Greška: {pair} -> {e}")
        return False

# =========================================================
# GENERATION LOOP (individual graphs)
# =========================================================
generated = 0
skipped = 0

for pair, labels in zip(pairs, labels_list):
    filename = os.path.join(
        output_folder,
        f"PairedSlope_{labels[0]}_vs_{labels[1]}.svg"
    )

    success = paired_slope_plot(df, pair, labels, filename)

    if success:
        generated += 1
    else:
        skipped += 1

# =========================================================
# COMBINED FIGURE: Teacher_1 / Teacher_1tg / Teacher_2 side by side, one shared legend
# =========================================================
combined_generated = False

if len(combined_pairs_order) == 3:
    try:
        # narrower width per subplot (same height as before), 1.5x larger fonts
        combined_fontsize_scale = 1.5
        fig, axes = plt.subplots(1, 3, figsize=(15, 5), sharey=True, gridspec_kw={'wspace': 0.4})

        n_values = []
        for idx, (ax, pair) in enumerate(zip(axes, combined_pairs_order)):
            labels = (display_label(pair[0]), display_label(pair[1]))
            n = draw_pair_on_ax(
                ax, df, pair, labels,
                show_ylabel=(idx == 0),
                fontsize_scale=combined_fontsize_scale,
                show_n_in_title=False
            )
            n_values.append(n)

        # N shown once in the legend instead of repeated in every subplot title
        if len(set(n_values)) == 1:
            n_label = f'N = {n_values[0]}'
        else:
            n_label = 'N = ' + ' / '.join(str(n) for n in n_values)

        fig.subplots_adjust(bottom=0.16, wspace=0.4)

        # single shared legend, close beneath the subplots (extra room reserved
        # because the "N = ..." title makes the legend box taller)
        fig.legend(
            handles=legend_elements,
            loc='upper center',
            bbox_to_anchor=(0.5, 0.03),
            ncol=3,
            borderaxespad=0.,
            fontsize=11 * combined_fontsize_scale,
            title=n_label,
            title_fontsize=11 * combined_fontsize_scale
        )

        combined_filename = os.path.join(
            output_folder,
            "PairedSlope_Combined_Teacher_1_vs_Teacher_2_vs_Teacher_1tg.svg"
        )
        fig.savefig(combined_filename, format='svg', bbox_inches='tight')
        plt.close(fig)

        combined_generated = True
        print(f"✔ Kombinirani graf spremljen: {combined_filename}")

    except Exception as e:
        print(f"❌ Greška pri izradi kombiniranog grafa: {e}")
else:
    print("⚠️ Preskočen kombinirani graf: nedostaje jedan ili više stupaca (Teacher_1, Teacher_1tg, Teacher_2)")

# =========================================================
# SUMMARY
# =========================================================
print("\n✅ GOTOVO")
print(f"✔ Generirano (pojedinačni grafovi): {generated}")
print(f"⚠️ Preskočeno (premalo podataka): {skipped}")
print(f"📊 Ukupno pokušaja (pojedinačni): {len(pairs)}")
print(f"✔ Kombinirani graf generiran: {combined_generated}")
print(f"📁 Output: {output_folder}")
