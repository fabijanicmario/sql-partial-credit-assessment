// Prompt configuration 8-9 (DeepSeek-V4-Pro + database schema + general grading instructions),
// used for the main dataset: run 50001 = FER (ACTIVE_SCHEMA_SOURCE = 1), run 500 = ABU
// (ACTIVE_SCHEMA_SOURCE = 2). Points are derived from the returned percentage.
// The Streamflix DDL below lists 23 of the 25 tables (packparam and payment are not included),
// exactly as sent to the model; see databases/ for the complete schema.

import "dotenv/config";
import pg from "pg";
import fs from "fs";
import path from "path";

const { Client } = pg;
const DB_URL = process.env.DATABASE_URL;
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

// GA release as of Aug 2026. Swap to "deepseek/deepseek-v4-pro" (no suffix)
// if you want the earlier Apr-2026 snapshot instead.
const MODEL = "deepseek/deepseek-v4-pro-0813";

// Run number stored with every score (500 = ABU, 50001 = FER in the study); override with RUN_NUMBER.
const RUN_NUMBER = Number(process.env.RUN_NUMBER || 500);
const CALL_TIMEOUT_MS = 90000; // "high" reasoning effort generates a lot of thinking tokens before the answer

// How many grading calls to run in parallel. Sequential (1) is what made 10
// rows take ~160s (~15s/row) — at that rate, 10,000 rows is ~41-42 hours.
// Raising this is the actual fix for speed, not the token/cost settings.
// Start conservative and watch the log for HTTP 429 (rate limit) errors; if
// you see none after a few hundred rows, try raising it further. There's no
// universal safe number — it depends on your OpenRouter account's rate limit
// tier, which you can check at https://openrouter.ai/settings/limits.
const CONCURRENCY = 8;

// How many not-yet-graded rows to pull and grade in this run. Combined with
// the NOT EXISTS filter in the query (skips rows already graded by
// gradingmethodid=6), this is what makes chunking work: just re-run the
// script and it automatically picks up the next BATCH_LIMIT ungraded rows —
// no need to hand-list specific idtograde values or track ranges yourself.
const BATCH_LIMIT = Number(process.env.BATCH_LIMIT || 1200);

// Fetching https://openrouter.ai/api/v1/generation after every call (for the
// 💰 cost log line) roughly doubles network round-trips per row. Useful while
// verifying cost on a small test batch; turn it off for large runs — you
// already know real cost/row (~€0.02-0.03) from prior test runs, and
// data.usage in the main response already gives you token counts for free.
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

async function callAgent({ system, user }) {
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
        // Static content first (system message, then the static head of the user
        // message), dynamic content last. DeepSeek's implicit prefix caching on
        // OpenRouter only reuses tokens up to the point where two requests first
        // diverge byte-for-byte, so ordering matters — see comments in
        // buildPrompt() for how the user message itself is split.
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],

        // --- Deterministic sampling ---
        temperature: 0, // greedy decoding: always pick the highest-probability token
        top_p: 1,        // no nucleus truncation (moot at temp=0, kept for explicitness)
        top_k: 1,        // restrict to a single candidate token (also moot at temp=0)
        seed: SEED,       // best-effort determinism; see note below on why it's not a guarantee

        // --- Reasoning ---
        // OpenRouter's unified reasoning API rejects combining "effort" and
        // "max_tokens" in the same reasoning object — only one is allowed.
        // IMPORTANT — confirmed from a 1000-row run: this max_tokens value is
        // NOT strictly enforced by several providers (seen well over 4000,
        // up to ~5959, from Ionstream/StreamLake/Phala/Cloudflare/Novita).
        // Treat it as a soft target, not a hard cost ceiling. It still helps
        // (raises the odds the provider stops reasoning sooner), it just
        // isn't guaranteed.
        reasoning: { max_tokens: 4000 },
        // Overall ceiling on reasoning + visible JSON answer combined. Raised
        // from 6000 -> 9000: since reasoning alone was observed up to ~5959
        // despite the cap above, 6000 total left near-zero room for the
        // actual answer on those calls, causing "response missing content"
        // errors — each one a real, billed, wasted generation that then
        // burned a retry attempt too. 9000 gives headroom for the answer even
        // when reasoning overruns its soft cap.
        max_tokens: 9000,

        // Ask the model to return raw JSON only, matching the previous CLI setup.
        response_format: { type: "json_object" },

        // Report cache token counts in the response so we can confirm hits (see below).
        usage: { include: true },

        // REVERTED: sort:"price" deterministically routes every call to the
        // SAME cheapest provider — fine at concurrency=1, but at CONCURRENCY=8
        // it means 8 simultaneous requests hit one provider at once, which
        // very likely caused the cascade of 90s timeouts seen in testing
        // (and retries kept re-hitting the same overloaded provider, since
        // sort:"price" picks it deterministically every time — no diversity
        // even across attempts). Reverting to no `provider` field restores
        // OpenRouter's default load balancing: still leans toward cheaper
        // providers (weighted by inverse-square of price), but spreads
        // requests across several instead of concentrating on one, which
        // matters once you're running things concurrently. If cost still
        // needs trimming after confirming this fixes the timeouts, consider
        // `provider: { sort: "throughput" }` instead of "price" — prioritizes
        // high-capacity providers, which tend to handle concurrent load
        // better, at a modest cost increase.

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

    // Best-effort: ask OpenRouter for this exact call's real $ cost. Adds a
    // second network round-trip per row, so it's opt-in via LOG_EXACT_COST —
    // leave off for large runs, turn on when spot-checking cost on a sample.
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

// === Sheme baza ===
const POSTGRES_SCHEMA = `CREATE TABLE Actor (
    ActorID INTEGER PRIMARY KEY,
    FirstName VARCHAR NOT NULL,
    LastName VARCHAR NOT NULL
);

CREATE TABLE Track (
    TrackID INTEGER PRIMARY KEY,
    TrackTitle VARCHAR NOT NULL,
    ReleaseDate DATE NOT NULL,
    Duration INTERVAL NOT NULL,
    AgeRestriction INTEGER,
    TrackRating NUMERIC,
    TrackType VARCHAR
);

CREATE TABLE ActorTrack (
    ActorID INTEGER NOT NULL REFERENCES Actor(ActorID),
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    CharacterName VARCHAR NOT NULL,
    PRIMARY KEY (ActorID, TrackID)
);

CREATE TABLE AudioLang (
    AudioLangID INTEGER PRIMARY KEY,
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    IsNative SMALLINT
);

CREATE TABLE Brand (
    BrandID INTEGER PRIMARY KEY,
    BrandName VARCHAR NOT NULL
);

CREATE TABLE Browser (
    BrowserID INTEGER PRIMARY KEY,
    BrowserName VARCHAR NOT NULL
);

CREATE TABLE DeviceType (
    DeviceTypeID INTEGER PRIMARY KEY,
    DeviceTypeName VARCHAR NOT NULL
);

CREATE TABLE Device (
    DeviceID VARCHAR PRIMARY KEY,
    BrandID INTEGER REFERENCES Brand(BrandID),
    DeviceTypeID INTEGER REFERENCES DeviceType(DeviceTypeID)
);

CREATE TABLE Genre (
    GenreID INTEGER PRIMARY KEY,
    GenreName VARCHAR NOT NULL
);

CREATE TABLE Language (
    LangID INTEGER PRIMARY KEY,
    LangName VARCHAR NOT NULL
);

CREATE TABLE Movie (
    TrackID INTEGER PRIMARY KEY REFERENCES Track(TrackID),
    BoxIncome INTEGER,
    PrevMovieID INTEGER REFERENCES Movie(TrackID)
);

CREATE TABLE Show (
    ShowID INTEGER PRIMARY KEY,
    ShowTitle VARCHAR NOT NULL,
    ShowRating NUMERIC
);

CREATE TABLE ShowEp (
    TrackID INTEGER PRIMARY KEY REFERENCES Track(TrackID),
    ShowID INTEGER NOT NULL REFERENCES Show(ShowID),
    SeasonNo INTEGER NOT NULL,
    EpisodeNo INTEGER NOT NULL
);

CREATE TABLE Subtitle (
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    SubtitleLangID INTEGER NOT NULL REFERENCES Language(LangID),
    PRIMARY KEY (TrackID, SubtitleLangID)
);

CREATE TABLE OscarCategory (
    OscarCategoryID INTEGER PRIMARY KEY,
    OscarCategoryName VARCHAR NOT NULL
);

CREATE TABLE OscarNominee (
    OscarNomineeID INTEGER PRIMARY KEY,
    OscarCategoryID INTEGER NOT NULL REFERENCES OscarCategory(OscarCategoryID),
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    IsWinner BOOLEAN NOT NULL,
    OscarYear INTEGER NOT NULL
);

CREATE TABLE Owner (
    OwnerID INTEGER PRIMARY KEY,
    OEmail VARCHAR NOT NULL,
    FirstName VARCHAR NOT NULL,
    LastName VARCHAR NOT NULL,
    DateOfBirth DATE NOT NULL,
    Gender VARCHAR NOT NULL
);

CREATE TABLE Pack (
    PackID INTEGER PRIMARY KEY,
    PackName VARCHAR NOT NULL,
    PricePerMonth INTEGER NOT NULL,
    StreamNo NUMERIC NOT NULL
);

CREATE TABLE OwnerPack (
    PackID INTEGER NOT NULL REFERENCES Pack(PackID),
    OwnerID INTEGER NOT NULL REFERENCES Owner(OwnerID),
    PackStartDateTime TIMESTAMP NOT NULL,
    PackEndDateTime TIMESTAMP,
    PRIMARY KEY (PackID, OwnerID)
);

CREATE TABLE Profile (
    OwnerID INTEGER NOT NULL REFERENCES Owner(OwnerID),
    ProfileName VARCHAR NOT NULL,
    PEmail VARCHAR,
    PAgeRestriction INTEGER,
    PRIMARY KEY (OwnerID, ProfileName)
);

CREATE TABLE ProfileTrack (
    OwnerID INTEGER NOT NULL,
    ProfileName VARCHAR NOT NULL,
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    Liked SMALLINT,
    PRIMARY KEY (OwnerID, ProfileName, TrackID),
    FOREIGN KEY (OwnerID, ProfileName) REFERENCES Profile(OwnerID, ProfileName)
);

CREATE TABLE TrackGenre (
    TrackID INTEGER NOT NULL REFERENCES Track(TrackID),
    GenreID INTEGER NOT NULL REFERENCES Genre(GenreID),
    PRIMARY KEY (TrackID, GenreID)
);

CREATE TABLE TrackView (
    DeviceID VARCHAR NOT NULL REFERENCES Device(DeviceID),
    BrowserID INTEGER REFERENCES Browser(BrowserID),
    ViewStartDateTime TIMESTAMP NOT NULL,
    TrackID INTEGER REFERENCES Track(TrackID),
    OwnerID INTEGER REFERENCES Owner(OwnerID),
    ProfileName VARCHAR,
    SavedProgress INTERVAL,
    ViewEndDateTime TIMESTAMP,
    PRIMARY KEY (DeviceID, ViewStartDateTime)
);
`;
const MSSQL_SCHEMA = `
CREATE TABLE Drzava (
    IDDrzava INT PRIMARY KEY,
    Naziv NVARCHAR(50)
);

CREATE TABLE Grad (
    IDGrad INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    DrzavaID INT FOREIGN KEY REFERENCES Drzava(IDDrzava)
);

CREATE TABLE Kupac (
    IDKupac INT PRIMARY KEY,
    Ime NVARCHAR(50),
    Prezime NVARCHAR(50),
    Email NVARCHAR(50),
    Telefon NVARCHAR(25),
    GradID INT FOREIGN KEY REFERENCES Grad(IDGrad)
);

CREATE TABLE Komercijalist (
    IDKomercijalist INT PRIMARY KEY,
    Ime NVARCHAR(50),
    Prezime NVARCHAR(50),
    StalniZaposlenik BIT
);

CREATE TABLE KreditnaKartica (
    IDKreditnaKartica INT PRIMARY KEY,
    Tip NVARCHAR(50),
    Broj NVARCHAR(25),
    IstekMjesec TINYINT,
    IstekGodina SMALLINT
);

CREATE TABLE Kategorija (
    IDKategorija INT PRIMARY KEY,
    Naziv NVARCHAR(50)
);

CREATE TABLE Potkategorija (
    IDPotkategorija INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    KategorijaID INT FOREIGN KEY REFERENCES Kategorija(IDKategorija)
);

CREATE TABLE Proizvod (
    IDProizvod INT PRIMARY KEY,
    Naziv NVARCHAR(50),
    BrojProizvoda NVARCHAR(25),
    Boja NVARCHAR(15),
    MinimalnaKolicinaNaSkladistu SMALLINT,
    CijenaBezPDV MONEY,
    PotkategorijaID INT FOREIGN KEY REFERENCES Potkategorija(IDPotkategorija)
);

CREATE TABLE Racun (
    IDRacun INT PRIMARY KEY,
    DatumIzdavanja DATETIME,
    BrojRacuna NVARCHAR(25),
    KupacID INT FOREIGN KEY REFERENCES Kupac(IDKupac),
    KomercijalistID INT FOREIGN KEY REFERENCES Komercijalist(IDKomercijalist),
    KreditnaKarticaID INT FOREIGN KEY REFERENCES KreditnaKartica(IDKreditnaKartica),
    Komentar NVARCHAR(128)
);

CREATE TABLE Stavka (
    IDStavka INT PRIMARY KEY,
    RacunID INT FOREIGN KEY REFERENCES Racun(IDRacun),
    ProizvodID INT FOREIGN KEY REFERENCES Proizvod(IDProizvod),
    Kolicina SMALLINT,
    CijenaPoKomadu MONEY,
    PopustUPostocima MONEY,
    UkupnaCijena NUMERIC(38,6)
);
`;

function getSchema(tasksourceid) {
  if (tasksourceid === 1) return { name: "PostgreSQL", ddl: POSTGRES_SCHEMA };
  if (tasksourceid === 2) return { name: "Microsoft SQL Server", ddl: MSSQL_SCHEMA };
  return null;
}

// Set this to the tasksourceid you're grading in THIS run (1 = PostgreSQL,
// 2 = MSSQL). Run the script once per source. This only pays off if you've
// also pinned a single upstream provider (see the `provider` field in
// callAgent) — otherwise a provider switch mid-run can silently reset the
// cache anyway and this optimization does nothing.
// Override with SCHEMA_SOURCE=1 (FER, PostgreSQL) or SCHEMA_SOURCE=2 (ABU, SQL Server).
const ACTIVE_SCHEMA_SOURCE = Number(process.env.SCHEMA_SOURCE || 2);
const ACTIVE_SCHEMA = getSchema(ACTIVE_SCHEMA_SOURCE);
if (!ACTIVE_SCHEMA) {
  throw new Error(`Unknown ACTIVE_SCHEMA_SOURCE: ${ACTIVE_SCHEMA_SOURCE}`);
}

// Fully static across every single call in the whole run — identical byte-for-byte
// regardless of task or student, INCLUDING the schema now that a run is scoped
// to one tasksourceid. This is the highest-value block to cache: with a pinned
// provider, only the very first call pays the cache-write cost; every call
// after that (any task, any student) gets a cache-read on all of this.
const SYSTEM_PROMPT = `You are an expert SQL grader. Grade the student's SQL solution and return ONLY a single JSON object — no explanation, no markdown, no other text before or after.

## Database schema (${ACTIVE_SCHEMA.name})
${ACTIVE_SCHEMA.ddl}

Grading instructions:
- Grade the student's SQL solution based solely on the task description, the reference solution, and your own analysis of the student's query.
- Use the database schema above to verify table names, column names, data types and relationships.
- Assess givenpercentage as a fine-grained, continuous judgment (any whole number 0-100) of how correct and complete the solution is — do not anchor it to round numbers like 0/50/100 just because the task happens to be worth few points. The number of max points the task is worth has no bearing on how granular your percentage assessment should be: a task worth 2 points and a task worth 20 points deserve equally precise judgment (e.g. 35%, 62%, 90% are all valid, expected outputs).
- Weigh each distinct issue you find (wrong operator, missing condition, wrong column, missing alias, unnecessary DISTINCT, etc.) proportionally to how much it affects correctness of the result, rather than defaulting to large fixed deductions.
- Do not include a points value — only the percentage. Points will be computed separately from your percentage.

## Required output format (feedback in Croatian)
{"idtograde":ID,"givenpercentage":NUMBER,"givenfeedback":"STRING","confidence":NUMBER,"confidencereasons":"STRING"}

- givenpercentage: whole number 0-100
- confidence: number 0–1 (1.0 = completely certain, 0.0 = completely uncertain)
- confidencereasons: a brief explanation in Croatian as to why you assigned that level of certainty`;

function buildPrompt(row) {
  // Guard rail: everything above assumes one schema for the whole run. If a
  // mixed-source row slips through the query filter, fail loudly rather than
  // silently grading against the wrong schema.
  // Number(...) guards against node-postgres returning tasksourceid as a
  // string (happens if the column is NUMERIC/DECIMAL rather than INTEGER) —
  // otherwise "1" !== 1 trips this even when the values genuinely match.
  if (Number(row.tasksourceid) !== ACTIVE_SCHEMA_SOURCE) {
    throw new Error(
      `Row idtograde=${row.idtograde} has tasksourceid=${row.tasksourceid}, ` +
      `but this run is pinned to ACTIVE_SCHEMA_SOURCE=${ACTIVE_SCHEMA_SOURCE}. ` +
      `Filter it out of the query or run a separate pass for that source.`
    );
  }

  // Static PER TASK (identical for every student graded against the same task —
  // task text, reference solution, max points; schema lives in SYSTEM_PROMPT).
  // Placed first in the user message so it forms a shared, cacheable prefix
  // across all rows for that task. Still benefits from same-task rows being
  // called close together — see the ORDER BY change in main().
  const staticHead = `## Task
${row.tasktext}

## Reference solution
${row.correctsolution}

## Max points
${row.maxpoints}`;

  // Dynamic PER STUDENT — changes on every call, placed last so it never breaks
  // the cached prefix above.
  const dynamicTail = `## Student solution
${row.studentsolution}

## idtograde for this submission
${row.idtograde}`;

  return { system: SYSTEM_PROMPT, user: `${staticHead}\n\n${dynamicTail}` };
}

// Guards against the "undefined/3 pts" bug: the model can return syntactically
// valid but empty/incomplete JSON (e.g. "{}"). JSON.parse won't throw on that,
// so without this check it silently gets treated as a successful grade and
// garbage (undefined -> null/0/"") gets written to the database. Throwing here
// instead lets the existing 3-attempt retry loop actually retry it.
function validateResult(result) {
  const missing = [];
  if (typeof result.givenpercentage !== "number" || result.givenpercentage < 0 || result.givenpercentage > 100) {
    missing.push("givenpercentage (mora biti broj 0-100)");
  }
  if (typeof result.givenfeedback !== "string" || result.givenfeedback.trim() === "") missing.push("givenfeedback");
  if (missing.length > 0) {
    throw new Error(`Nepotpun/prazan JSON odgovor modela — nedostaju polja: ${missing.join(", ")}`);
  }
}

async function insertResult(dbClient, row, result, raw) {
  // Points are derived from the model's percentage, not requested from the
  // model directly — this is what lets givenpercentage stay fine-grained
  // (e.g. 35%, 62%, 90%) even on a 2-point task, instead of being trapped in
  // whatever coarse increments integer points would otherwise force it into.
  // givenpoints is a REAL column, so no rounding to a whole number here —
  // store the exact fractional projection (e.g. 65% of 3 points = 1.95),
  // consistent with the fine-grained percentage rather than discarding it.
  const givenPoints = (result.givenpercentage / 100) * row.maxpoints;

  await dbClient.query(
    `
    INSERT INTO public.graded (
      togradeid, gradingmethodid, givenpoints, givenpercentage,
      givenfeedback, comment, teachergradedpoints,
      teachergradedpercentage, pool, run, maxpoints, rawresponse, confidence, confidencereasons
    )
    VALUES ($1, 6, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  `,
    [
      row.idtograde,
      givenPoints,
      result.givenpercentage,
      result.givenfeedback,
      `Run ${RUN_NUMBER} - openrouter ${MODEL}`,
      row.teachergradedpoints,
      row.teachergradedpercentage,
      `${row.idtaskpool} - ${row.taskpoolname}`,
      RUN_NUMBER,
      row.maxpoints,
      raw,
      result.confidence ?? null,
      result.confidencereasons || null,
    ]
  );
  log(`   ✅ [ID ${row.idtograde}] ${givenPoints.toFixed(2)}/${row.maxpoints} pts (${result.givenpercentage}%) — ${result.givenfeedback}`);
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
      validateResult(result);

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
// once instead of one at a time. rows is already ORDER BY task.idtask, so
// workers still tend to be grading the same task concurrently, preserving
// most of the prefix-cache benefit even though execution isn't strictly
// sequential per task anymore.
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
    const { rows } = await dbClient.query(`
      SELECT tograde.idtograde, task.tasksourceid, tograde.studentsolution, task.correctsolution,
             tograde.teacherfeedback, tograde.teachergradedpoints, tograde.teachergradedpercentage,
             task.maxpoints, task.taskcode, taskpool.idtaskpool,
             taskpool.taskpoolname, task.tasktext
      FROM public.tograde
      INNER JOIN public.task ON tograde.taskid = task.idtask
      INNER JOIN public.taskconfig ON taskconfig.idtaskconfig = task.taskconfigid
      INNER JOIN public.taskpool ON taskpool.idtaskpool = taskconfig.taskpoolid
      WHERE tograde.studentsolution IS NOT NULL AND trim(tograde.studentsolution) != ''
        AND task.tasksourceid = $1
        -- Skip rows already graded by THIS method (6 = pure LLM grading),
        -- regardless of which RUN_NUMBER did it. This makes the script
        -- idempotent: re-running the script (e.g. after a crash, or to mop up
        -- rows that failed all 3 attempts) only processes what's still
        -- missing, instead of re-grading (and re-paying for) everything.
        AND NOT EXISTS (
          SELECT 1 FROM public.graded g
          WHERE g.togradeid = tograde.idtograde AND g.gradingmethodid = 6
        )
        -- To grade specific rows instead of the next BATCH_LIMIT ungraded
        -- ones, comment out the LIMIT below and uncomment this — a real
        -- comma-separated list, no line breaks:
      -- AND tograde.idtograde > 59181   -- (batch filter used in the original run)
      ORDER BY task.idtask, tograde.idtograde
      LIMIT $2`, [ACTIVE_SCHEMA_SOURCE, BATCH_LIMIT]);
    // Grouped by task (not just idtograde) so all students answering the same
    // task are graded back-to-back. The system + schema/task/reference prefix
    // built in buildPrompt() is then identical for a whole run of consecutive
    // calls, which is what lets DeepSeek's implicit caching on OpenRouter kick
    // in and reuse it instead of reprocessing that block from scratch each time.

    log(`📄 Log ove sesije: ${LOG_FILE}`);
    log(`🔎 Pronađeno ${rows.length} zapisa. Pokrećem OpenRouter (${MODEL}) grading, concurrency=${CONCURRENCY}...`);

    const { passed, failed, failedIds } = await runPool(dbClient, rows, CONCURRENCY);

    log(`\n📊 Rezultat: ${passed} uspješno, ${failed} neuspješno.`);
    if (failedIds.length > 0) {
      log(`⚠ Neuspješno ocijenjeni idtograde (nakon 3 pokušaja): ${failedIds.join(", ")}`);
      log(`   Ponovno pokreni skriptu s istim ID rasponom — NOT EXISTS filter će automatski preskočiti već ocijenjene i pokušati samo ove.`);
    }
  } finally {
    await dbClient.end();
    log("🏁 Skripta gotova.");
  }
}

main();