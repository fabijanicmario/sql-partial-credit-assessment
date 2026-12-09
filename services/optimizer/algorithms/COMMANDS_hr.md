# Naredbe za sve tri razine (PSO i BO) + praćenje rezultata

Napomena: `py` pretpostavlja Python launcher na Windowsu. Sve naredbe pokretati iz mape
`services/optimizer/algorithms`. Svaku naredbu ponoviti (identicnu) dok se ne ispise "Cilj dosegnut"
- checkpoint/baza automatski pamte napredak izmedju pokretanja.

---

## Gdje pratiti rezultate

### Tijekom pokretanja (uzivo, u istom prozoru)
Svaka evaluacija (cestica / trial) ispisuje se odmah u terminal: MSE, je li OK, trajanje,
broj pokusaja. Na kraju svake iteracije/kruga trialova ispisuje se trenutno globalno najbolji MSE.

### Privremeni rezultati (izmedju pokretanja, ili u DRUGOM prozoru dok prvi radi)
Koristiti `check_status.py` - cita samo checkpoint/bazu, NIKAD ne pokrece runner, pa je
potpuno sigurno pozvati ga bilo kada, ukljucujuci dok pso_search.py/bo_search.py aktivno rade:
```bash
py check_status.py --run-id <run-id>              # jedno pokretanje
py check_status.py --all --out-dir ./output        # svi run-id-evi u output/ odjednom
```
Za razinu 2/3, gdje se `--out-dir` mijenja po poolu, `--all` pregled raditi po pojedinom
`--out-dir` (vidi naredbe ispod - svaki pool/kombinacija ima svoj `--out-dir`).

Sirovi podaci (svaka evaluacija, s parametrima) su u:
`<out-dir>/evaluations/<algoritam>_<run-id>.jsonl` (jedan JSON redak po evaluaciji).

### Konacni rezultati (nakon "Cilj dosegnut")
- `<out-dir>/<run-id>_summary.txt` - train/test MSE, najbolji parametri, cijela povijest.
- `<out-dir>/final/<run-id>_best_train_per_solution.csv` i `..._test_per_solution.csv` -
  rezultat po pojedinom rjesenju (idtask, pool, izvor, bodovi), za daljnju analizu
  (razlaganje po kategoriji, klasterski bootstrap i sl.).

---

## RAZINA 1: cijeli skup

Mjereno trajanje: 1 puna trening evaluacija ≈ 33.1 min. PSO ukupno ≈ 88h, BO ukupno ≈ 79h.

PSO (8 iteracija ukupno, 1 po pokretanju):
```bash
py pso_search.py --run-id pso_r1 --seed 42 --iterations-per-run 1
```
BO (144 triala ukupno, 14 po pokretanju):
```bash
py bo_search.py --run-id bo_r1 --seed 42 --trials-per-run 14
```
Pracenje: `py check_status.py --run-id pso_r1` / `py check_status.py --run-id bo_r1`

---

## RAZINA 2: po poolu (SAMO za pobjednicki algoritam iz razine 1)

| Pool | n (train) | Ukupno |
|---|---|---|
| 1 | 215 | PSO ~3.0h / BO ~2.7h |
| 2 | 1567 | PSO ~19.8h / BO ~17.8h |
| 3 | 127 | PSO ~1.9h / BO ~1.7h |
| 4 | 1408 | PSO ~17.8h / BO ~16.0h |
| 5 | 1470 | PSO ~18.6h / BO ~16.7h |
| 6 | 371 | PSO ~4.9h / BO ~4.4h |
| 7 | 697 | PSO ~9.0h / BO ~8.1h |
| 8 | 657 | PSO ~8.5h / BO ~7.6h |
| 9 | 539 | PSO ~7.0h / BO ~6.3h |
| 10 | 26 | PSO ~0.6h / BO ~0.5h |

**Naredbe (odaberite PSO ili BO odjeljak prema pobjedniku):**

### Pool 1 (n=215 train)
Ako je pobjednik PSO (~3.0h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool1 --seed 42 --pools 1 --iterations-per-run 8 --out-dir ./output_r2_pool1_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool1 --out-dir ./output_r2_pool1_pso`

Ako je pobjednik BO (~2.7h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool1 --seed 42 --pools 1 --trials-per-run 144 --out-dir ./output_r2_pool1_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool1 --out-dir ./output_r2_pool1_bo`

### Pool 2 (n=1567 train)
Ako je pobjednik PSO (~19.8h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool2 --seed 42 --pools 2 --iterations-per-run 1 --out-dir ./output_r2_pool2_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool2 --out-dir ./output_r2_pool2_pso`

Ako je pobjednik BO (~17.8h, 64 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool2 --seed 42 --pools 2 --trials-per-run 64 --out-dir ./output_r2_pool2_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool2 --out-dir ./output_r2_pool2_bo`

### Pool 3 (n=127 train)
Ako je pobjednik PSO (~1.9h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool3 --seed 42 --pools 3 --iterations-per-run 8 --out-dir ./output_r2_pool3_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool3 --out-dir ./output_r2_pool3_pso`

Ako je pobjednik BO (~1.7h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool3 --seed 42 --pools 3 --trials-per-run 144 --out-dir ./output_r2_pool3_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool3 --out-dir ./output_r2_pool3_bo`

### Pool 4 (n=1408 train)
Ako je pobjednik PSO (~17.8h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool4 --seed 42 --pools 4 --iterations-per-run 1 --out-dir ./output_r2_pool4_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool4 --out-dir ./output_r2_pool4_pso`

Ako je pobjednik BO (~16.0h, 71 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool4 --seed 42 --pools 4 --trials-per-run 71 --out-dir ./output_r2_pool4_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool4 --out-dir ./output_r2_pool4_bo`

### Pool 5 (n=1470 train)
Ako je pobjednik PSO (~18.6h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool5 --seed 42 --pools 5 --iterations-per-run 1 --out-dir ./output_r2_pool5_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool5 --out-dir ./output_r2_pool5_pso`

Ako je pobjednik BO (~16.7h, 68 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool5 --seed 42 --pools 5 --trials-per-run 68 --out-dir ./output_r2_pool5_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool5 --out-dir ./output_r2_pool5_bo`

### Pool 6 (n=371 train)
Ako je pobjednik PSO (~4.9h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool6 --seed 42 --pools 6 --iterations-per-run 8 --out-dir ./output_r2_pool6_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool6 --out-dir ./output_r2_pool6_pso`

Ako je pobjednik BO (~4.4h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool6 --seed 42 --pools 6 --trials-per-run 144 --out-dir ./output_r2_pool6_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool6 --out-dir ./output_r2_pool6_bo`

### Pool 7 (n=697 train)
Ako je pobjednik PSO (~9.0h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool7 --seed 42 --pools 7 --iterations-per-run 1 --out-dir ./output_r2_pool7_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool7 --out-dir ./output_r2_pool7_pso`

Ako je pobjednik BO (~8.1h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool7 --seed 42 --pools 7 --trials-per-run 144 --out-dir ./output_r2_pool7_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool7 --out-dir ./output_r2_pool7_bo`

### Pool 8 (n=657 train)
Ako je pobjednik PSO (~8.5h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool8 --seed 42 --pools 8 --iterations-per-run 8 --out-dir ./output_r2_pool8_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool8 --out-dir ./output_r2_pool8_pso`

Ako je pobjednik BO (~7.6h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool8 --seed 42 --pools 8 --trials-per-run 144 --out-dir ./output_r2_pool8_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool8 --out-dir ./output_r2_pool8_bo`

### Pool 9 (n=539 train)
Ako je pobjednik PSO (~7.0h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool9 --seed 42 --pools 9 --iterations-per-run 8 --out-dir ./output_r2_pool9_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool9 --out-dir ./output_r2_pool9_pso`

Ako je pobjednik BO (~6.3h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool9 --seed 42 --pools 9 --trials-per-run 144 --out-dir ./output_r2_pool9_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool9 --out-dir ./output_r2_pool9_bo`

### Pool 10 (n=26 train)
Ako je pobjednik PSO (~0.6h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r2_pool10 --seed 42 --pools 10 --iterations-per-run 8 --out-dir ./output_r2_pool10_pso
```
Pracenje: `py check_status.py --run-id pso_r2_pool10 --out-dir ./output_r2_pool10_pso`

Ako je pobjednik BO (~0.5h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r2_pool10 --seed 42 --pools 10 --trials-per-run 144 --out-dir ./output_r2_pool10_bo
```
Pracenje: `py check_status.py --run-id bo_r2_pool10 --out-dir ./output_r2_pool10_bo`

---

## RAZINA 3: po (pool, izvor) - SAMO za pobjednicki algoritam, samo djeljive kombinacije

| Pool/Izvor | n (train) | Test zad. | Ukupno | Napomena |
|---|---|---|---|---|
| 1/2 | 215 | 8 | PSO ~3.0h / BO ~2.7h |  |
| 2/1 | 1480 | 8 | PSO ~18.7h / BO ~16.8h |  |
| 2/2 | 87 | 6 | PSO ~1.4h / BO ~1.2h |  |
| 3/2 | 127 | 7 | PSO ~1.9h / BO ~1.7h |  |
| 4/1 | 1207 | 3 | PSO ~15.3h / BO ~13.8h |  |
| 4/2 | 201 | 14 | PSO ~2.8h / BO ~2.5h |  |
| 5/1 | 1467 | 4 | PSO ~18.5h / BO ~16.7h |  |
| 6/1 | 266 | 4 | PSO ~3.6h / BO ~3.2h |  |
| 6/2 | 105 | 4 | PSO ~1.6h / BO ~1.4h |  |
| 7/1 | 658 | 2 | PSO ~8.5h / BO ~7.6h |  |
| 7/2 | 39 | 1 | PSO ~0.8h / BO ~0.7h | nisko pouzdano (1 test zad.) |
| 8/1 | 656 | 2 | PSO ~8.4h / BO ~7.6h |  |
| 9/1 | 480 | 3 | PSO ~6.3h / BO ~5.6h |  |
| 9/2 | 59 | 1 | PSO ~1.0h / BO ~0.9h | nisko pouzdano (1 test zad.) |
| 10/2 | 26 | 2 | PSO ~0.6h / BO ~0.5h |  |

**Naredbe:**

### Pool 1 / izvor 2 (n=215 train)
Ako je pobjednik PSO (~3.0h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool1_src2 --seed 42 --pools 1 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool1_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool1_src2 --out-dir ./output_r3_pool1_src2_pso`

Ako je pobjednik BO (~2.7h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool1_src2 --seed 42 --pools 1 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool1_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool1_src2 --out-dir ./output_r3_pool1_src2_bo`

### Pool 2 / izvor 1 (n=1480 train)
Ako je pobjednik PSO (~18.7h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool2_src1 --seed 42 --pools 2 --tasksources 1 --iterations-per-run 1 --out-dir ./output_r3_pool2_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool2_src1 --out-dir ./output_r3_pool2_src1_pso`

Ako je pobjednik BO (~16.8h, 68 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool2_src1 --seed 42 --pools 2 --tasksources 1 --trials-per-run 68 --out-dir ./output_r3_pool2_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool2_src1 --out-dir ./output_r3_pool2_src1_bo`

### Pool 2 / izvor 2 (n=87 train)
Ako je pobjednik PSO (~1.4h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool2_src2 --seed 42 --pools 2 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool2_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool2_src2 --out-dir ./output_r3_pool2_src2_pso`

Ako je pobjednik BO (~1.2h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool2_src2 --seed 42 --pools 2 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool2_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool2_src2 --out-dir ./output_r3_pool2_src2_bo`

### Pool 3 / izvor 2 (n=127 train)
Ako je pobjednik PSO (~1.9h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool3_src2 --seed 42 --pools 3 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool3_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool3_src2 --out-dir ./output_r3_pool3_src2_pso`

Ako je pobjednik BO (~1.7h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool3_src2 --seed 42 --pools 3 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool3_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool3_src2 --out-dir ./output_r3_pool3_src2_bo`

### Pool 4 / izvor 1 (n=1207 train)
Ako je pobjednik PSO (~15.3h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool4_src1 --seed 42 --pools 4 --tasksources 1 --iterations-per-run 1 --out-dir ./output_r3_pool4_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool4_src1 --out-dir ./output_r3_pool4_src1_pso`

Ako je pobjednik BO (~13.8h, 83 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool4_src1 --seed 42 --pools 4 --tasksources 1 --trials-per-run 83 --out-dir ./output_r3_pool4_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool4_src1 --out-dir ./output_r3_pool4_src1_bo`

### Pool 4 / izvor 2 (n=201 train)
Ako je pobjednik PSO (~2.8h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool4_src2 --seed 42 --pools 4 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool4_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool4_src2 --out-dir ./output_r3_pool4_src2_pso`

Ako je pobjednik BO (~2.5h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool4_src2 --seed 42 --pools 4 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool4_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool4_src2 --out-dir ./output_r3_pool4_src2_bo`

### Pool 5 / izvor 1 (n=1467 train)
Ako je pobjednik PSO (~18.5h, 1 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool5_src1 --seed 42 --pools 5 --tasksources 1 --iterations-per-run 1 --out-dir ./output_r3_pool5_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool5_src1 --out-dir ./output_r3_pool5_src1_pso`

Ako je pobjednik BO (~16.7h, 69 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool5_src1 --seed 42 --pools 5 --tasksources 1 --trials-per-run 69 --out-dir ./output_r3_pool5_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool5_src1 --out-dir ./output_r3_pool5_src1_bo`

### Pool 6 / izvor 1 (n=266 train)
Ako je pobjednik PSO (~3.6h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool6_src1 --seed 42 --pools 6 --tasksources 1 --iterations-per-run 8 --out-dir ./output_r3_pool6_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool6_src1 --out-dir ./output_r3_pool6_src1_pso`

Ako je pobjednik BO (~3.2h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool6_src1 --seed 42 --pools 6 --tasksources 1 --trials-per-run 144 --out-dir ./output_r3_pool6_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool6_src1 --out-dir ./output_r3_pool6_src1_bo`

### Pool 6 / izvor 2 (n=105 train)
Ako je pobjednik PSO (~1.6h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool6_src2 --seed 42 --pools 6 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool6_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool6_src2 --out-dir ./output_r3_pool6_src2_pso`

Ako je pobjednik BO (~1.4h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool6_src2 --seed 42 --pools 6 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool6_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool6_src2 --out-dir ./output_r3_pool6_src2_bo`

### Pool 7 / izvor 1 (n=658 train)
Ako je pobjednik PSO (~8.5h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool7_src1 --seed 42 --pools 7 --tasksources 1 --iterations-per-run 8 --out-dir ./output_r3_pool7_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool7_src1 --out-dir ./output_r3_pool7_src1_pso`

Ako je pobjednik BO (~7.6h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool7_src1 --seed 42 --pools 7 --tasksources 1 --trials-per-run 144 --out-dir ./output_r3_pool7_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool7_src1 --out-dir ./output_r3_pool7_src1_bo`

### Pool 7 / izvor 2 (n=39 train)
Ako je pobjednik PSO (~0.8h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool7_src2 --seed 42 --pools 7 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool7_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool7_src2 --out-dir ./output_r3_pool7_src2_pso`

Ako je pobjednik BO (~0.7h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool7_src2 --seed 42 --pools 7 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool7_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool7_src2 --out-dir ./output_r3_pool7_src2_bo`

### Pool 8 / izvor 1 (n=656 train)
Ako je pobjednik PSO (~8.4h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool8_src1 --seed 42 --pools 8 --tasksources 1 --iterations-per-run 8 --out-dir ./output_r3_pool8_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool8_src1 --out-dir ./output_r3_pool8_src1_pso`

Ako je pobjednik BO (~7.6h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool8_src1 --seed 42 --pools 8 --tasksources 1 --trials-per-run 144 --out-dir ./output_r3_pool8_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool8_src1 --out-dir ./output_r3_pool8_src1_bo`

### Pool 9 / izvor 1 (n=480 train)
Ako je pobjednik PSO (~6.3h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool9_src1 --seed 42 --pools 9 --tasksources 1 --iterations-per-run 8 --out-dir ./output_r3_pool9_src1_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool9_src1 --out-dir ./output_r3_pool9_src1_pso`

Ako je pobjednik BO (~5.6h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool9_src1 --seed 42 --pools 9 --tasksources 1 --trials-per-run 144 --out-dir ./output_r3_pool9_src1_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool9_src1 --out-dir ./output_r3_pool9_src1_bo`

### Pool 9 / izvor 2 (n=59 train)
Ako je pobjednik PSO (~1.0h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool9_src2 --seed 42 --pools 9 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool9_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool9_src2 --out-dir ./output_r3_pool9_src2_pso`

Ako je pobjednik BO (~0.9h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool9_src2 --seed 42 --pools 9 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool9_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool9_src2 --out-dir ./output_r3_pool9_src2_bo`

### Pool 10 / izvor 2 (n=26 train)
Ako je pobjednik PSO (~0.6h, 8 iter./pokretanju):
```bash
py pso_search.py --run-id pso_r3_pool10_src2 --seed 42 --pools 10 --tasksources 2 --iterations-per-run 8 --out-dir ./output_r3_pool10_src2_pso
```
Pracenje: `py check_status.py --run-id pso_r3_pool10_src2 --out-dir ./output_r3_pool10_src2_pso`

Ako je pobjednik BO (~0.5h, 144 trialova/pokretanju):
```bash
py bo_search.py --run-id bo_r3_pool10_src2 --seed 42 --pools 10 --tasksources 2 --trials-per-run 144 --out-dir ./output_r3_pool10_src2_bo
```
Pracenje: `py check_status.py --run-id bo_r3_pool10_src2 --out-dir ./output_r3_pool10_src2_bo`
