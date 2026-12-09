// ============================================================================
// hybrid_3_final_decision_llm.js
// ----------------------------------------------------------------------------
// Treća hibridna metoda: LLM kao ARBITAR donosi finalnu ocjenu SQL rješenja
// isključivo na temelju tri već izračunate ocjene (DA, SA, LLM) i LLM
// pouzdanosti. Arbitar NE vidi zadatak, SQL kod ni ocjenu nastavnika.
//
// Poziva OpenRouter API na ISTI način i s ISTIM modelom i postavkama kao
// skripta kojom je dobivena pojedinačna LLM ocjena (grade_openrouter_...js):
// temperature 0, top_p 1, top_k 1, seed 42, reasoning max_tokens 4000,
// max_tokens 9000, response_format json_object.
//
// Ostalo:
//   - obrađuje ISTE ulazne datoteke kao 1. i 2. hibridna metoda (FER i ABU),
//   - ocjene se šalju dosljedno na skali 0–100 (ulaz je 0–1, decimalni zarez),
//   - neutralan prompt: opisuje metode, ali NE propisuje heuristike odlučivanja,
//   - (v4) ulaz je binarni DA (…_DA_binaran.csv, isti kao za 1. i 2. metodu);
//     opis DA dopunjen: DA je binaran, a 0 ne govori koliko je rješenje netočno;
//     decisionbasis sadrži SAMO oznake metoda (npr. "SA+LLM"), bez obrazloženja
//     (obrazloženje ide u finalfeedback); drugi oblik se odbija i ponavlja,
//   - ocjena nastavnika se nikad ne čita u kodu (samo se prepisuje u izlaz
//     kroz originalni redak, radi kasnije evaluacije),
//   - provjera JSON odgovora i raspona vrijednosti, uz ponovni pokušaj,
//   - paralelni pozivi (CONCURRENCY) i nastavak nakon prekida,
//   - u izlaz se zapisuju model, provider, tokeni i vrijeme poziva,
//   - sve se ispisuje i u log datoteku.
//
// Potrebno: npm i dotenv csv-parse csv-stringify  (Node 18+ zbog fetch)
//           .env s OPENROUTER_API_KEY=...
// ============================================================================

import "dotenv/config";
import fs from "fs";
import path from "path";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";

// ────────────────────────────────────────────────────────────────────────────
// KONFIGURACIJA  ← mijenjaj ovdje
// ────────────────────────────────────────────────────────────────────────────
const DATA_DIR   = process.env.DATA_DIR   || path.join(process.cwd(), "data");
// NOVI izlazni folder: skripta preskače rješenja koja već imaju arbiter_status = "ok"
// u izlaznoj datoteci, pa bi u starom folderu (v3) preskočila svih 500.
const OUTPUT_DIR = process.env.OUTPUT_DIR || path.join(process.cwd(), "output");

// Same input files as hybrid methods 1 and 2 (docs/data-format.md: hybrid_input_{FER,ABU}.csv);
// override with INPUT_FER / INPUT_ABU, or grade one institution only with ONLY=FER or ONLY=ABU.
const JOBS = [
  { name: "FER", input: process.env.INPUT_FER || path.join(DATA_DIR, "hybrid_input_FER.csv"),
    output: path.join(OUTPUT_DIR, "Hybrid_3_final_decision_FER_DA_binaran.csv") },
  { name: "ABU", input: process.env.INPUT_ABU || path.join(DATA_DIR, "hybrid_input_ABU.csv"),
    output: path.join(OUTPUT_DIR, "Hybrid_3_final_decision_ABU_DA_binaran.csv") },
].filter(j => !process.env.ONLY || j.name === process.env.ONLY);

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

// Isti model kao za pojedinačnu LLM ocjenu (LLM_score).
const MODEL = "deepseek/deepseek-v4-pro-0813";

const SEED            = 42;
const CALL_TIMEOUT_MS = 90000;  // reasoning model troši dosta tokena prije odgovora
const CONCURRENCY     = 8;      // paralelni pozivi; smanji ako vidiš HTTP 429
const MAX_RETRIES     = 3;      // pokušaja po rješenju (uključuje nevaljane odgovore)
const LIMIT           = process.env.LIMIT ? Number(process.env.LIMIT) : null;   // e.g. LIMIT=10 for a trial run
const CSV_DELIMITER   = ";";

// true  = šalji samo providerima koji podržavaju SVE tražene parametre
//         (temperature, top_p, top_k, seed, response_format…); ako takvih nema,
//         poziv vraća grešku umjesto tihog ignoriranja. Ako proba (LIMIT = 10)
//         javlja da nema dostupnih endpointa, najprije izbaci top_k iz body-ja
//         u callModel() (uz temperature 0 nema učinka) i to navedi u radu.
// false = ponašanje kao kod LLM ocjenjivanja (OpenRouter sam bira providera;
//         nepodržani parametri se tiho ispuštaju).
const REQUIRE_PARAMETERS = true;

// Nazivi stupaca u ulaznom CSV-u.
const COLUMNS = {
  id:             "idtograde",
  tasksourceid:   "tasksourceid",   // opcionalno, samo za log
  da_score:       "DA_score",
  sa_score:       "SA_score",
  llm_score:      "LLM_score",
  llm_confidence: "LLM_confidence",
};
// NAPOMENA: stupac s ocjenom nastavnika (Teacher_score) namjerno NIJE ovdje.
// Kod ga nikad ne čita; prepisuje se u izlaz samo kao dio originalnog retka.

// ────────────────────────────────────────────────────────────────────────────
// Logiranje (konzola + datoteka)
// ────────────────────────────────────────────────────────────────────────────
const LOG_DIR = path.join(OUTPUT_DIR, "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(LOG_DIR, `arbiter_${new Date().toISOString().replace(/[:.]/g, "-")}.log`);

function log(...a) {
  const line = a.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}
function logError(...a) {
  const line = a.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
  console.error(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Greška zbog koje nema smisla nastavljati (nema kredita, neispravan ključ):
// skripta se odmah zaustavlja, a rješenje se NE označava kao neuspjelo, pa se
// pri sljedećem pokretanju normalno ponovno pošalje.
class FatalApiError extends Error {}
let STOP_REASON = null;

// ────────────────────────────────────────────────────────────────────────────
// Poziv OpenRoutera (iste postavke kao kod LLM ocjenjivanja)
// ────────────────────────────────────────────────────────────────────────────
async function callModel({ system, user }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);

  try {
    const body = {
      model: MODEL,
      messages: [
        { role: "system", content: system },   // statično → prefix caching
        { role: "user",   content: user },     // dinamično (ocjene)
      ],
      temperature: 0,
      top_p: 1,
      top_k: 1,
      seed: SEED,
      reasoning: { max_tokens: 4000 },
      max_tokens: 9000,
      response_format: { type: "json_object" },
      usage: { include: true },
    };
    if (REQUIRE_PARAMETERS) body.provider = { require_parameters: true };

    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "HTTP-Referer": "http://localhost",
        "X-Title": "sql-grader-arbiter",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      const msg = `OpenRouter HTTP ${response.status}: ${errText.slice(0, 500)}`;
      // 402 = nema dovoljno kredita; 401 = neispravan/nevažeći API ključ
      if (response.status === 402 || response.status === 401 ||
          /insufficient (credits|balance|funds)/i.test(errText)) {
        throw new FatalApiError(msg);
      }
      throw new Error(msg);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const meta = {
      provider:          data?.provider ?? "",
      prompt_tokens:     data?.usage?.prompt_tokens ?? "",
      completion_tokens: data?.usage?.completion_tokens ?? "",
      reasoning_tokens:  data?.usage?.completion_tokens_details?.reasoning_tokens ?? "",
      finish_reason:     data?.choices?.[0]?.finish_reason ?? "",
    };
    if (meta.finish_reason === "length") {
      logError(`   ⚠ finish_reason=length – odgovor je odrezan (povećaj max_tokens).`);
    }
    if (!content) {
      throw new Error(`OpenRouter odgovor bez sadržaja: ${JSON.stringify(data).slice(0, 500)}`);
    }
    return { content: content.trim(), meta };
  } catch (err) {
    if (err.name === "AbortError") throw new Error(`TIMEOUT nakon ${CALL_TIMEOUT_MS / 1000}s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Pomoćne funkcije za brojeve (decimalni zarez, skala)
// ────────────────────────────────────────────────────────────────────────────
function toNumber(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().replace(",", ".");
  if (s === "" || s.toLowerCase() === "nan") return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
}

// Brojevi u izlazu s decimalnim zarezom, kao u ulaznim datotekama.
function fmt(x, digits) {
  return Number(x).toFixed(digits).replace(".", ",");
}

// Ulazne datoteke ostaju iste kao za 1. i 2. metodu (skala 0–1, decimalni zarez).
// Samo pri slaganju prompta ocjene se pretvaraju u 0–100 s decimalnom točkom
// (npr. "0,734" → "73.4"), da model ne dobije dvosmislen zapis sa zarezom.
// DA = -1 ili prazno znači "nepoznato" → "N/A".
function toPercentText(v) {
  const x = toNumber(v);
  if (x === null || x < 0) return "N/A";
  const pct = x > 1.5 ? x : x * 100;   // ako je već 0–100, ne množi ponovno
  return pct.toFixed(1);
}

function toConfidenceText(v) {
  const x = toNumber(v);
  if (x === null) return null;
  const c = x > 1.5 ? x / 100 : x;
  return c.toFixed(2);
}

// ────────────────────────────────────────────────────────────────────────────
// Prompt (engleski, kao kod LLM ocjenjivanja) — NEUTRALAN: opisuje metode,
// ne propisuje kako odlučiti. Obrazloženja se traže na hrvatskom.
// System poruka je potpuno statična (ista za svaki poziv), a user poruka
// sadrži samo ocjene konkretnog rješenja.
// ────────────────────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are an expert grading arbiter. You will NOT see the task or the SQL solutions.
For each student SQL solution you only receive three grades already computed by three different
grading methods (DA, SA, LLM), together with the self-reported confidence of the LLM. All grades
are on a 0–100 scale, and the LLM confidence is on a 0–1 scale. Combine the grades into a single
final grade on the same 0–100 scale and return ONLY a single JSON object — no explanation outside
the JSON, no markdown, no other text before or after.

## Grading methods

1. DA – Dynamic analysis: the student's SQL query is executed on a test database and the returned
   data are compared with the data returned by the reference solution (the same number of rows
   and the same values, regardless of row order). The grade is binary: 100 if the query returns
   the same result as the reference solution, and 0 if the query fails or returns a different
   result. A grade of 0 therefore does not indicate how incorrect the solution is: a completely
   wrong query and an almost correct query with a minor error both receive 0. The method assesses
   only the final execution result, not the structure or the intent of the query.

2. SA – Static analysis: the structure (syntax tree) of the student's query is compared with the
   structure of the reference solution. Predefined percentages are deducted for specific types of
   structural differences. The query is not executed. The method can detect structural
   differences that DA does not see, but it may also penalize solutions that are semantically
   equivalent but structurally different.

3. LLM: a grade previously assigned by a large language model based on the task description, the
   reference solution, and the student's query, together with the model's self-reported confidence
   (0–1). It is more flexible and can take the intent of the query into account, but it may be
   inconsistent.

## Instructions
- You have no access to the task or the SQL code; base your decision solely on the grades, the LLM
  confidence and the described properties of the methods.
- Decide yourself how to combine the grades; you do not have to compute an average.
- finalpercentage: a number between 0 and 100 (may be decimal), on the same scale as the input grades.
- decisionbasis: ONLY the label(s) of the method(s) you relied on most: "DA", "SA", "LLM", or a
  combination joined with "+", such as "SA+LLM" or "DA+SA+LLM" (labels only, no other text).
- finalfeedback: a brief justification in Croatian, mentioning where DA/SA/LLM agree or disagree.
- confidence: a number between 0.0 and 1.0 (how certain you are about the final decision).
- confidencereasons: a brief explanation in Croatian.

## Required output format (JSON only, no markdown)
{"finalpercentage":NUMBER,"decisionbasis":"STRING","finalfeedback":"STRING","confidence":NUMBER,"confidencereasons":"STRING"}`;

function buildPrompt(row) {
  const confText = row.llm_confidence !== null ? ` (LLM confidence, 0–1 scale: ${row.llm_confidence})` : "";
  const user = `## Grades for this solution (0–100 scale)
- DA_score: ${row.da_score}
- SA_score: ${row.sa_score}
- LLM_score: ${row.llm_score}${confText}`;
  return { system: SYSTEM_PROMPT, user };
}

// ────────────────────────────────────────────────────────────────────────────
// Provjera odgovora
// ────────────────────────────────────────────────────────────────────────────
function parseAndValidate(raw) {
  const start = raw.indexOf("{"), end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(`Odgovor ne sadrži JSON objekt: ${raw.slice(0, 200)}`);
  const result = JSON.parse(raw.substring(start, end + 1));

  const fp = toNumber(result.finalpercentage);
  if (fp === null || fp < 0 || fp > 100) {
    throw new Error(`finalpercentage izvan raspona 0–100: ${result.finalpercentage}`);
  }
  const conf = toNumber(result.confidence);
  if (conf !== null && (conf < 0 || conf > 1)) {
    throw new Error(`confidence izvan raspona 0–1: ${result.confidence}`);
  }
  // decisionbasis: samo oznake metoda (npr. "SA+LLM"); drugi oblik → ponovni pokušaj
  const db = typeof result.decisionbasis === "string" ? result.decisionbasis.trim().toUpperCase() : "";
  if (!/^(DA|SA|LLM)(\s*\+\s*(DA|SA|LLM))*$/.test(db)) {
    throw new Error(`decisionbasis nije u obliku oznaka metoda: ${result.decisionbasis}`);
  }
  result.decisionbasis = db.replace(/\s+/g, "");
  return { ...result, finalpercentage: fp, confidence: conf };
}

// ────────────────────────────────────────────────────────────────────────────
// Čitanje ulaza i dosadašnjeg izlaza (nastavak nakon prekida)
// ────────────────────────────────────────────────────────────────────────────
function loadRows(inputPath) {
  const raw = fs.readFileSync(inputPath, "utf-8");
  // input may be ";"- or ","-separated (the output is always written with CSV_DELIMITER)
  const firstLine = raw.split(/\r?\n/, 1)[0];
  const inDelim = firstLine.includes(";") ? ";" : ",";
  const records = parse(raw, { columns: true, skip_empty_lines: true, bom: true,
                               delimiter: inDelim, trim: true });
  if (records.length === 0) throw new Error(`CSV je prazan: ${inputPath}`);

  const headers = Object.keys(records[0]);
  const required = ["id", "da_score", "sa_score", "llm_score"];
  const missing = required.filter(k => !headers.includes(COLUMNS[k]));
  if (missing.length) {
    throw new Error(`Nedostaju stupci ${missing.map(k => COLUMNS[k]).join(", ")} u ${inputPath}. ` +
                    `Pronađeni stupci: ${headers.join(", ")}`);
  }
  if (!headers.includes(COLUMNS.llm_confidence)) {
    log(`⚠️  Stupac ${COLUMNS.llm_confidence} nije pronađen – pouzdanost se neće slati.`);
  }

  let rows = records.map(r => ({
    id:             String(r[COLUMNS.id]),
    tasksourceid:   r[COLUMNS.tasksourceid],
    da_score:       toPercentText(r[COLUMNS.da_score]),
    sa_score:       toPercentText(r[COLUMNS.sa_score]),
    llm_score:      toPercentText(r[COLUMNS.llm_score]),
    llm_confidence: toConfidenceText(r[COLUMNS.llm_confidence]),
    _original:      r,
  }));
  if (LIMIT) rows = rows.slice(0, LIMIT);
  return rows;
}

function loadExisting(outputPath) {
  if (!fs.existsSync(outputPath)) return [];
  const raw = fs.readFileSync(outputPath, "utf-8");
  if (!raw.trim()) return [];
  return parse(raw, { columns: true, skip_empty_lines: true, bom: true, delimiter: CSV_DELIMITER });
}

// ────────────────────────────────────────────────────────────────────────────
// Obrada jednog rješenja
// ────────────────────────────────────────────────────────────────────────────
async function processRow(jobName, row) {
  let lastError = "", lastRaw = "", lastMeta = {};
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      log(`\n➡ ${jobName} idtograde=${row.id} | pokušaj ${attempt} | ` +
          `DA=${row.da_score} SA=${row.sa_score} LLM=${row.llm_score}`);
      const { content, meta } = await callModel(buildPrompt(row));
      lastRaw = content; lastMeta = meta;
      const result = parseAndValidate(content);

      log(`   ✅ ${jobName} idtograde=${row.id} | final=${result.finalpercentage} | ` +
          `temelj: ${result.decisionbasis} | provider=${meta.provider}, reasoning=${meta.reasoning_tokens}`);
      return {
        ...row._original,
        finalpercentage:          fmt(result.finalpercentage / 100, 4), // 0–1, kao ostale ocjene
        finalpercentage_0_100:    fmt(result.finalpercentage, 2),
        decisionbasis:            result.decisionbasis,
        finalfeedback:            result.finalfeedback ?? "",
        final_confidence:         result.confidence === null ? "" : fmt(result.confidence, 2),
        final_confidence_reasons: result.confidencereasons ?? "",
        arbiter_model:            MODEL,
        arbiter_provider:         meta.provider,
        arbiter_prompt_tokens:    meta.prompt_tokens,
        arbiter_completion_tokens: meta.completion_tokens,
        arbiter_reasoning_tokens: meta.reasoning_tokens,
        arbiter_finish_reason:    meta.finish_reason,
        arbiter_timestamp:        new Date().toISOString(),
        arbiter_status:           "ok",
        arbiter_attempts:         attempt,
        raw_llm_response:         content,
      };
    } catch (err) {
      if (err instanceof FatalApiError) throw err;   // bez ponavljanja – zaustavi sve
      lastError = err.message;
      logError(`   ❌ ${jobName} idtograde=${row.id}: ${err.message}`);
      await sleep(1000);
    }
  }
  return {
    ...row._original,
    finalpercentage: "", finalpercentage_0_100: "",
    decisionbasis: "", finalfeedback: "",
    final_confidence: "", final_confidence_reasons: "",
    arbiter_model: MODEL,
    arbiter_provider: lastMeta.provider ?? "",
    arbiter_prompt_tokens: "", arbiter_completion_tokens: "",
    arbiter_reasoning_tokens: "", arbiter_finish_reason: lastMeta.finish_reason ?? "",
    arbiter_timestamp: new Date().toISOString(),
    arbiter_status: `failed: ${lastError}`.slice(0, 300),
    arbiter_attempts: MAX_RETRIES,
    raw_llm_response: lastRaw,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Obrada jednog skupa (FER ili ABU) — paralelno, uz postupno spremanje
// ────────────────────────────────────────────────────────────────────────────
async function runJob(job) {
  log(`\n${"=".repeat(70)}\n ${job.name}: ${job.input}\n${"=".repeat(70)}`);
  const rows = loadRows(job.input);
  fs.mkdirSync(path.dirname(job.output), { recursive: true });

  // Rezultati po idtograde; već uspješni se preskaču, neuspjeli pokušavaju ponovno.
  const byId = new Map();
  for (const r of loadExisting(job.output)) byId.set(String(r[COLUMNS.id]), r);
  const todo = rows.filter(r => byId.get(r.id)?.arbiter_status !== "ok");
  log(`🔎 ${rows.length} rješenja; već obrađeno: ${rows.length - todo.length}; ` +
      `preostalo: ${todo.length} | model=${MODEL}, concurrency=${CONCURRENCY}`);

  const save = () => {
    // Redoslijed kao u ulaznoj datoteci; samo retci koji već imaju rezultat.
    const out = rows.map(r => byId.get(r.id)).filter(Boolean);
    fs.writeFileSync(job.output, stringify(out, { header: true, delimiter: CSV_DELIMITER }), "utf-8");
  };

  let next = 0, passed = 0, failed = 0;
  async function worker() {
    while (next < todo.length && !STOP_REASON) {
      const row = todo[next++];
      try {
        const out = await processRow(job.name, row);
        byId.set(row.id, out);
        out.arbiter_status === "ok" ? passed++ : failed++;
        save();
      } catch (err) {
        if (!(err instanceof FatalApiError)) throw err;
        // Rješenje se ne zapisuje → pri sljedećem pokretanju ide ponovno.
        if (!STOP_REASON) {
          STOP_REASON = err.message;
          logError(`\n⛔ ${job.name} idtograde=${row.id}: ${err.message}`);
          logError(`⛔ Zaustavljam slanje novih poziva (čekam da završe pozivi koji su već u tijeku).`);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, () => worker()));
  save();

  if (STOP_REASON) {
    const doneNow = rows.filter(r => byId.get(r.id)?.arbiter_status === "ok").length;
    log(`\n⛔ ${job.name}: prekinuto. Spremljeno ${doneNow}/${rows.length} uspješnih odluka ` +
        `(${passed} u ovom pokretanju).`);
    log(`   Nadoplati kredit (ili provjeri API ključ) i pokreni skriptu ponovno – ` +
        `nastavit će gdje je stala.`);
    log(`📄 Izlaz: ${job.output}`);
    return;
  }

  const failedIds = rows.filter(r => byId.get(r.id)?.arbiter_status !== "ok").map(r => r.id);
  log(`\n📊 ${job.name}: ${passed} novo uspješno, ${rows.length - todo.length} preskočeno (već gotovo), ` +
      `${failed} neuspješno.`);
  if (failedIds.length) {
    log(`⚠ Bez valjane odluke: ${failedIds.join(", ")}`);
    log(`   Pokreni skriptu ponovno – pokušat će se samo ta rješenja.`);
  }
  log(`📄 Izlaz: ${job.output}`);
}

async function main() {
  if (!OPENROUTER_API_KEY) {
    throw new Error("Nedostaje OPENROUTER_API_KEY (dodaj ga u .env datoteku).");
  }
  log(`📄 Log: ${LOG_FILE}`);
  log(`Model: ${MODEL} | temperature=0, top_p=1, top_k=1, seed=${SEED} | ` +
      `require_parameters=${REQUIRE_PARAMETERS}`);
  for (const job of JOBS) {
    await runJob(job);
    if (STOP_REASON) {
      log("\n⛔ Skripta zaustavljena prije kraja (vidi poruku iznad).");
      process.exitCode = 2;
      return;
    }
  }
  log("🏁 Gotovo.");
}

main().catch(err => {
  logError("Fatalna greška:", err.message ?? String(err));
  process.exit(1);
});