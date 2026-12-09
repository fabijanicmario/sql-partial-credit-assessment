// Baseline prompt, Experiment 1 (Table 5): four LLMs, identical prompt, 100 submissions.
// The prompt is in Croatian (S1 gives it in English translation). No database schema.
// The same script was run once per model, changing MODEL, RUN_NUMBER, GRADINGMETHOD_ID,
// the TOGRADE_IDS list and the reasoning setting:
//
//   run   model                           gradingmethodid  reasoning            submissions
//   63    google/gemini-3.1-pro-preview   4                default              47 (first sample)
//   66    anthropic/claude-opus-4.6       5                default              47 (first sample)
//   65    deepseek/deepseek-v4-pro-0813   6                max_tokens 4000      47 (first sample)
//   7063  google/gemini-3.1-pro-preview   4                default              53 (added)
//   7066  anthropic/claude-opus-4.6       5                default              53 (added)
//   7065  deepseek/deepseek-v4-pro-0813   6                max_tokens 4000      53 (added)
//   7001  openai/gpt-4.1-2025-04-14       3                none (commented out) all 100
//
// The file is in the state of run 65.

import "dotenv/config";
import pg from "pg";
import fs from "fs";
import path from "path";

const { Client } = pg;
const DB_URL = process.env.DATABASE_URL;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

// OpenRouter slug for Gemini 3.1 Pro (verified: the original
// google/gemini-3-pro-preview no longer has any active provider on
// OpenRouter — "No endpoints found" — it was superseded by this 3.1
// release, served by Google Vertex + Google AI Studio).
// const MODEL = "google/gemini-3.1-pro-preview";
// const MODEL = "openai/gpt-4.1-2025-04-14";
const MODEL = "deepseek/deepseek-v4-pro-0813"
// const MODEL = "anthropic/claude-opus-4.6"

// New run id for this Gemini 3 Pro pass on the fixed 100-solution reference
// set (togradeid list below). Pick a value that doesn't already exist in
// public.graded.run — check before running if you're not sure.
const RUN_NUMBER = 65;

// public.gradingmethod lookup (confirmed from the live DB):
//   1 = Dynamic analysis   2 = Static analysis   3 = ChatGPT
//   4 = Gemini             5 = Claude            6 = deepseek-v4-pro-0813
// This run is Gemini, so it must use id 4 — NOT a hardcoded/reused id from
// another model (id 6 belongs to DeepSeek and would mislabel every row).
const GRADINGMETHOD_ID = 6;

const CALL_TIMEOUT_MS = 90000; // reasoning models can take a while before the answer lands

// This run grades a FIXED list of togradeid values (not "the next N ungraded
// rows"), hardcoded here rather than read from a CSV at runtime — taken
// verbatim from exp1_100_togradeid.csv (the 100-solution reference set used
// for Claude run=100 / ChatGPT run=1 / Gemini run=4700).
const TOGRADE_IDS = [
  1174, 1298, 1481, 1489, 1683, 2003, 4822, 4994, 5870, 7024,
  7287, 7399, 7603, 7788, 9188, 9210, 10005, 10026, 11174, 11328,
  11565, 11647, 11666, 11695, 11920, 12185, 12250, 12252, 12821, 13017,
  13389, 14070, 14144, 14290, 14358, 14471, 14573, 14651, 14664, 14702,
  14815, 14958, 15113, 15820, 16034, 16402, 16732, 17205, 17234, 17523,
  17965, 17994, 18022, 18157, 18331, 18361, 18458, 18462, 18531, 18625,
  18824, 18837, 18963, 19039, 19219, 19238, 19268, 19288, 19345, 19409,
  19430, 19498, 19609, 19908, 19933, 19949, 19956, 20089, 20274, 20293,
  20300, 20349, 20352, 20402, 20443, 20455, 20469, 20474, 20476, 20493,
  20501, 20507, 20526, 20661, 20662, 20922, 20980, 21098, 21505, 21506,
]; // n = 100
// const TOGRADE_IDS = [
//   21505, 21506
// ]; // n = 100

// How many grading calls to run in parallel. Only 100 rows total here, so a
// modest concurrency is enough; raise it if you don't see HTTP 429s.
const CONCURRENCY = 8;

// Fetching https://openrouter.ai/api/v1/generation after every call (for the
// 💰 cost log line) roughly doubles network round-trips per row. Fine to
// leave on for a batch this small (100 rows).
const LOG_EXACT_COST = false;

// Fixed seed for run-to-run reproducibility. Change this only if you
// deliberately want a different sampling stream for a re-grade.
const SEED = 42;

// --- Logging: everything printed to the console also gets written to a file,
// so you can review a run after it finishes without having had to manually
// redirect stdout. One file per run, timestamped so re-runs don't overwrite
// each other.
const LOG_DIR = path.join(process.cwd(), "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(
  LOG_DIR,
  `run_${RUN_NUMBER}_${new Date().toISOString().replace(/[:.]/g, "-")}.log`
);

function log(...args) {
  const line = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}

function logError(...args) {
  const line = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  console.error(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callAgent({ user }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        // Optional but recommended by OpenRouter for attribution/rankings:
        "HTTP-Referer": "http://localhost",
        "X-Title": "sql-grader",
      },
      body: JSON.stringify({
        model: MODEL,
        // No system message: the whole prompt (instructions + task + student
        // solution) is sent as a single user message — see buildPrompt().
        messages: [{ role: "user", content: user }],

        // --- Deterministic sampling ---
        temperature: 0, // greedy decoding: always pick the highest-probability token
        top_p: 1,        // no nucleus truncation (moot at temp=0, kept for explicitness)
        seed: SEED,       // best-effort determinism; not all providers honor this

        // --- Reasoning ---
        // Gemini 3 Pro is a reasoning model; OpenRouter's unified reasoning API
        // rejects combining "effort" and "max_tokens" in the same object.
        reasoning: { max_tokens: 4000 },
        max_tokens: 9000,

        // Ask the model to return raw JSON only.
        response_format: { type: "json_object" },

        // Report cache token counts in the response so we can confirm hits.
        usage: { include: true },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`OpenRouter HTTP ${response.status}: ${errText.slice(0, 500)}`);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error(`OpenRouter response missing content: ${JSON.stringify(data).slice(0, 500)}`);
    }

    const cachedTokens = data?.usage?.prompt_tokens_details?.cached_tokens;
    const promptTokens = data?.usage?.prompt_tokens;
    const completionTokens = data?.usage?.completion_tokens;
    const reasoningTokens = data?.usage?.completion_tokens_details?.reasoning_tokens;
    const finishReason = data?.choices?.[0]?.finish_reason;
    if (promptTokens != null) {
      log(
        `   💾 prompt=${promptTokens} (cached=${cachedTokens ?? 0}), ` +
        `completion=${completionTokens ?? "?"} (reasoning=${reasoningTokens ?? "?"}), ` +
        `finish_reason=${finishReason ?? "?"}, provider=${data?.provider ?? "?"}`
      );
      if (finishReason === "length") {
        logError(
          `   ⚠ finish_reason=length — the model was cut off before finishing. ` +
          `Raise reasoning.max_tokens / max_tokens above, or the JSON answer may be truncated/unparsable.`
        );
      }
    }

    if (LOG_EXACT_COST && data?.id) {
      try {
        const genResp = await fetch(`https://openrouter.ai/api/v1/generation?id=${data.id}`, {
          headers: { Authorization: `Bearer ${OPENROUTER_API_KEY}` },
        });
        if (genResp.ok) {
          const gen = (await genResp.json())?.data;
          if (gen) {
            log(
              `   💰 cost=$${gen.total_cost?.toFixed(4)} ` +
              `(prompt=${gen.native_tokens_prompt}, completion=${gen.native_tokens_completion}, ` +
              `reasoning=${gen.native_tokens_reasoning ?? 0}, provider=${gen.provider_name})`
            );
          }
        }
      } catch {
        // non-fatal — cost visibility only, never block grading on this
      }
    }

    return content.trim();
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`TIMEOUT after ${CALL_TIMEOUT_MS / 1000}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function buildPrompt(row) {
  // No database schema in the prompt — grading relies only on the task
  // description, the reference solution, and the student's own SQL query.
  const staticHead = `## Task
${row.tasktext}

## Reference solution
${row.correctsolution}

## Max points
${row.maxpoints}`;

  const instructions = `Ti si asistent koji ocjenjuje studentske SQL odgovore.

Ocijeni studentsko rješenje, dodijeli broj bodova (0–${row.maxpoints}),
izračunaj postotak (givenpoints/maxpoints*100),
i napiši kratki feedback u kojem objašnjavaš pogreške ili manjkavosti.

Vrati STROGO JSON oblika:
{"givenpoints": number, "givenpercentage": number, "givenfeedback": string}`;

  const dynamicTail = `${instructions}

## Student solution
${row.studentsolution}

## idtograde for this submission
${row.idtograde}`;

  return { user: `${staticHead}\n\n${dynamicTail}` };
}


// Guards against the "undefined/3 pts" bug: the model can return syntactically
// valid but empty/incomplete JSON. Throwing here lets the existing 3-attempt
// retry loop actually retry it.
function validateResult(result, row) {
  const missing = [];
  if (typeof result.givenpoints !== "number" || result.givenpoints < 0 || result.givenpoints > Number(row.maxpoints) + 1e-6) {
    missing.push(`givenpoints (mora biti broj 0-${row.maxpoints})`);
  }
  if (typeof result.givenpercentage !== "number" || result.givenpercentage < 0 || result.givenpercentage > 100) {
    missing.push("givenpercentage (mora biti broj 0-100)");
  }
  if (typeof result.givenfeedback !== "string" || result.givenfeedback.trim() === "") missing.push("givenfeedback");
  if (missing.length > 0) {
    throw new Error(`Nepotpun/prazan JSON odgovor modela — nedostaju polja: ${missing.join(", ")}`);
  }
}

async function insertResult(dbClient, row, result, raw) {
  // Both givenpoints and givenpercentage are taken directly from the model's
  // own JSON output (per the requested prompt, which asks the model to
  // compute the percentage itself), not re-derived server-side. We only log
  // a warning if the model's own arithmetic looks inconsistent, without
  // overriding either value.
  const expectedPct = (result.givenpoints / Number(row.maxpoints)) * 100;
  if (Math.abs(expectedPct - result.givenpercentage) > 1) {
    log(
      `   ⚠ [ID ${row.idtograde}] model's givenpercentage (${result.givenpercentage}) ` +
      `doesn't match givenpoints/maxpoints*100 (${expectedPct.toFixed(1)}) — stored as-is.`
    );
  }

  await dbClient.query(
    `
    INSERT INTO public.graded (
      togradeid, gradingmethodid, givenpoints, givenpercentage,
      givenfeedback, comment, teachergradedpoints,
      teachergradedpercentage, pool, run, maxpoints, rawresponse
    )
    VALUES ($1, $12, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `,
    [
      row.idtograde,
      result.givenpoints,
      result.givenpercentage,
      result.givenfeedback,
      `Run ${RUN_NUMBER} - openrouter ${MODEL}`,
      row.teachergradedpoints,
      row.teachergradedpercentage,
      `${row.idtaskpool} - ${row.taskpoolname}`,
      RUN_NUMBER,
      row.maxpoints,
      raw,
      GRADINGMETHOD_ID,
    ]
  );
  log(`   ✅ [ID ${row.idtograde}] ${result.givenpoints}/${row.maxpoints} pts (${result.givenpercentage}%) — ${result.givenfeedback}`);
}

// Grades a single row, with the existing 3-attempt retry. Pulled out of
// main() so it can be run by multiple concurrent workers.
async function processRow(dbClient, row) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      log(`\n➡ ID: ${row.idtograde} | Pokušaj ${attempt}`);
      const raw = await callAgent(buildPrompt(row));

      let result;
      try {
        const cleaned = raw.substring(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
        result = JSON.parse(cleaned);
      } catch (parseErr) {
        throw new Error(`JSON parse failed (${parseErr.message}). Raw (prvih 300 znakova): ${raw.slice(0, 300)}`);
      }
      validateResult(result, row);

      await insertResult(dbClient, row, result, raw);
      return true;
    } catch (err) {
      logError(`   ❌ Greška [ID ${row.idtograde}]: ${err.message}`);
      await sleep(1000);
    }
  }
  return false;
}

// Simple worker-pool: CONCURRENCY workers each pull the next row off a shared
// index and grade it, so up to CONCURRENCY OpenRouter calls are in flight at
// once instead of one at a time.
async function runPool(dbClient, rows, concurrency) {
  let nextIndex = 0;
  let passed = 0;
  let failed = 0;
  const failedIds = [];

  async function worker() {
    while (nextIndex < rows.length) {
      const row = rows[nextIndex++];
      const ok = await processRow(dbClient, row);
      if (ok) {
        passed++;
      } else {
        failed++;
        failedIds.push(row.idtograde);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
  return { passed, failed, failedIds };
}

async function main() {
  if (!OPENROUTER_API_KEY) {
    throw new Error("Missing OPENROUTER_API_KEY env var (add it to your .env file).");
  }

  const dbClient = new Client({ connectionString: DB_URL });
  await dbClient.connect();

  try {
    const { rows } = await dbClient.query(
      `
      SELECT tograde.idtograde, tograde.studentsolution, task.correctsolution,
             tograde.teacherfeedback, tograde.teachergradedpoints, tograde.teachergradedpercentage,
             task.maxpoints, task.taskcode, taskpool.idtaskpool,
             taskpool.taskpoolname, task.tasktext
      FROM public.tograde
      INNER JOIN public.task ON tograde.taskid = task.idtask
      INNER JOIN public.taskconfig ON taskconfig.idtaskconfig = task.taskconfigid
      INNER JOIN public.taskpool ON taskpool.idtaskpool = taskconfig.taskpoolid
      WHERE tograde.idtograde = ANY($1::int[])
        AND tograde.studentsolution IS NOT NULL AND trim(tograde.studentsolution) != ''
        -- Idempotent re-runs: if the script crashes partway through, running
        -- it again only grades togradeid values from the list above that
        -- THIS run number AND THIS grading method haven't already graded.
        -- Checking gradingmethodid too (not just run) matters because a
        -- togradeid+run combo can already be occupied by an unrelated
        -- grading method (e.g. a leftover "Dynamic analysis" placeholder
        -- row) — without this, such rows would be mistaken for "already
        -- graded by this script" and silently skipped.
        AND NOT EXISTS (
          SELECT 1 FROM public.graded g
          WHERE g.togradeid = tograde.idtograde AND g.run = $2 AND g.gradingmethodid = $3
        )
      ORDER BY task.idtask, tograde.idtograde`,
      [TOGRADE_IDS, RUN_NUMBER, GRADINGMETHOD_ID]
    );

    log(`📄 Log ove sesije: ${LOG_FILE}`);
    log(
      `🔎 Fiksni popis od ${TOGRADE_IDS.length} togradeid vrijednosti; ` +
      `${rows.length} ih još nije ocijenjeno u run=${RUN_NUMBER}. ` +
      `Pokrećem OpenRouter (${MODEL}) grading, concurrency=${CONCURRENCY}...`
    );

    if (rows.length === 0) {
      log("✅ Svi zadani togradeid već ocijenjeni pod ovim run brojem — nema što raditi.");
      return;
    }

    const { passed, failed, failedIds } = await runPool(dbClient, rows, CONCURRENCY);

    log(`\n📊 Rezultat: ${passed} uspješno, ${failed} neuspješno.`);
    if (failedIds.length > 0) {
      log(`⚠ Neuspješno ocijenjeni idtograde (nakon 3 pokušaja): ${failedIds.join(", ")}`);
      log(`   Ponovno pokreni skriptu — NOT EXISTS filter će automatski preskočiti već ocijenjene i pokušati samo ove.`);
    }
  } finally {
    await dbClient.end();
    log("🏁 Skripta gotova.");
  }
}

main();