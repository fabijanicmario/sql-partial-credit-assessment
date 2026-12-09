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
input_csv = os.path.join(os.environ.get("SPC_WORKDIR", "."), "data", "Random_100_graded.csv")
input_csv = os.path.normpath(input_csv)
print("Koristim CSV:", input_csv)

# =========================================================
# OUTPUT FOLDER
# =========================================================
output_folder = os.path.join(os.environ.get("SPC_WORKDIR", "."), "output/Paired slope/Po tasksourceID i SA - NEW/")
os.makedirs(output_folder, exist_ok=True)

# =========================================================
# Učitavanje podataka
# =========================================================
df = pd.read_csv(input_csv, sep=';', decimal=',')

# Definicija parova za usporedbu (redoslijed u kombiniranoj slici: lijevo -> desno)
pairs = [
    ('Teacher_gs', 'Teacher_1'),
    ('Teacher_gs', 'Teacher_2'),
]

# Prikazni nazivi (koriste se u naslovima, oznakama osi i nazivima datoteka)
display_names = {
    'Teacher_gs': 'SA',
    'Teacher_1': 'Teacher_1',
    'Teacher_2': 'Teacher_2',
}

pair_labels = [
    (display_names[p0], display_names[p1])
    for p0, p1 in pairs
]

# Prikazni nazivi za tasksourceid (koriste se kao naslov iznad kombinirane slike).
# Dodajte ovdje još parova po potrebi; task_id koji nije naveden prikazuje se kao "Task {id}".
task_display_names = {
    1: "FER",
    2: "ABU",
}

def task_title(task_id):
    return task_display_names.get(task_id, f"Task {task_id}")

# Pretvori u numeric + očisti
all_cols = ['Teacher_gs', 'Teacher_1', 'Teacher_2']
for col in all_cols:
    df[col] = pd.to_numeric(df[col], errors='coerce')

df = df.dropna(subset=all_cols)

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
def draw_pair_on_ax(ax, df_plot, pair, labels, show_ylabel=True, min_n=2, fontsize_scale=1.0):
    title_fs = 12 * fontsize_scale
    label_fs = 11 * fontsize_scale
    tick_fs = 10 * fontsize_scale

    n = len(df_plot)

    if n < min_n:
        ax.set_title(f'{labels[0]} vs {labels[1]} - insufficient data', fontsize=title_fs)
        return n

    x_base = np.array([0, 1])

    for _, row in df_plot.iterrows():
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
    ax.set_title(f'{labels[0]} vs {labels[1]}', fontsize=title_fs)
    ax.tick_params(axis='y', labelsize=tick_fs)
    ax.grid(axis='y')

    return n

# =========================================================
# COMBINED FIGURE FOR ONE TASK: 2 pairs side by side, one shared legend
# =========================================================
def paired_slope_combined_plot(df_task, task_id, filename, min_n=2):
    try:
        fontsize_scale = 1.5
        fig, axes = plt.subplots(1, 2, figsize=(10, 5), sharey=True, gridspec_kw={'wspace': 0.4})

        n_values = []
        for idx, (ax, pair, labels) in enumerate(zip(axes, pairs, pair_labels)):
            n = draw_pair_on_ax(
                ax, df_task, pair, labels,
                show_ylabel=(idx == 0),
                min_n=min_n,
                fontsize_scale=fontsize_scale
            )
            n_values.append(n)

        # N shown once in the legend instead of repeated in every subplot title
        if len(set(n_values)) == 1:
            n_label = f'N = {n_values[0]}'
        else:
            n_label = 'N = ' + ' / '.join(str(n) for n in n_values)

        fig.suptitle(task_title(task_id), fontsize=14 * fontsize_scale)

        fig.subplots_adjust(top=0.82, bottom=0.16, wspace=0.4)

        # single shared legend, close beneath the subplots (extra room reserved
        # because the "N = ..." title makes the legend box taller)
        fig.legend(
            handles=legend_elements,
            loc='upper center',
            bbox_to_anchor=(0.5, 0.03),
            ncol=3,
            borderaxespad=0.,
            fontsize=11 * fontsize_scale,
            title=n_label,
            title_fontsize=11 * fontsize_scale
        )

        fig.savefig(filename, format='svg', bbox_inches='tight')
        plt.close(fig)

        return True

    except Exception as e:
        print(f"❌ Greška: task {task_id} -> {e}")
        return False

# =========================================================
# GENERIRAJ JEDNU KOMBINIRANU SLIKU PO TASKSOURCEID
# =========================================================
generated = 0
skipped = 0

for task_id, grupa in df.groupby('tasksourceid'):
    filename = os.path.join(
        output_folder,
        f"PairedSlope_Combined_task_{task_id}.svg"
    )

    success = paired_slope_combined_plot(
        df_task=grupa,
        task_id=task_id,
        filename=filename
    )

    if success:
        generated += 1
    else:
        skipped += 1

print("\n✅ GOTOVO")
print(f"✔ Generirano (kombinirane slike po tasku): {generated}")
print(f"⚠️ Preskočeno: {skipped}")
print(f"📁 Output: {output_folder}")
