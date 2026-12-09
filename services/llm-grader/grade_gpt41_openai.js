// GPT-4.1 grading through the OpenAI API: run 1 (baseline) and the prompt configurations of
// Experiment 2 (Table 6), runs 2-7. The prompt is in Croatian (S1 gives English translations).
//
// The script was edited before each run: the SQL query selects one engine (1 = PostgreSQL/FER,
// 2 = SQL Server/ABU) and one assignment pool, the system prompt holds the schema of that
// database and the clause instructions of that pool, and the run number is written in the
// INSERT below. This file is the preserved state of run 5 (configuration 4-5, clause weights)
// for FER pool 9 (Subquery in WHERE). The exact prompt variants of runs 2-3 and 6-7 were not
// preserved as scripts; they are documented in Supplementary File S1 (Section S3.4).
//
// The Streamflix DDL in the prompt lists 23 of the 25 tables (packparam and payment are not
// included), exactly as sent to the model.

import "dotenv/config";   // učitava .env datoteku
import pg from "pg";
import fetch from "node-fetch";

const { Client } = pg;

const DB_URL = process.env.DATABASE_URL;
const OPENAI_KEY = process.env.OPENAI_API_KEY;

if (!DB_URL) throw new Error("DATABASE_URL nije postavljen u .env");
if (!OPENAI_KEY) throw new Error("OPENAI_API_KEY nije postavljen u .env");

// === Opisi poolova ===
const pool_opisi = {
  '1': 'Jednostavni upiti',
  '2': 'Jednostavna spajanja',
  '3': 'Vanjska spajanja',
  '4': 'Višestruka spajanja',
  '5': 'Složena spajanja',
  '6': 'Jednostavna grupiranja',
  '7': 'Napredna grupiranja',
  '8': 'Podupiti u SELECT',
  '9': 'Podupiti u WHERE'
};

// SQL za dohvat studentskih rješenja
const SELECT_SUBMISSIONS = `
    SELECT tograde.idtograde, tograde.studentsolution, task.correctsolution, 
           tograde.teacherfeedback, tograde.teachergradedpoints, tograde.teachergradedpercentage,
           task.maxpoints, task.taskcode, task.engineid, task.taskconfigid, taskpool.idtaskpool,
           taskpool.taskpoolname
    FROM tograde
    INNER JOIN task ON tograde.taskid = task.idtask
    INNER JOIN taskconfig ON taskconfig.idtaskconfig = task.taskconfigid
    INNER JOIN taskpool ON taskpool.idtaskpool = taskconfig.taskpoolid
    WHERE tograde.studentsolution IS NOT NULL AND task.engineid=1 AND taskpool.idtaskpool=9
    ORDER BY tograde.idtograde ASC
`;

const MODEL = "gpt-4.1-2025-04-14";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

async function callOpenAI(prompt) {
  const res = await fetch(OPENAI_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${OPENAI_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: prompt,
      temperature: 0.0,
      max_tokens: 500,
    }),
  });

  if (!res.ok) {
    throw new Error(`OpenAI error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  return data.choices[0].message.content;
}

function buildPrompt(row) {
  return [
    {
      role: "system",
      content: `Ti si asistent koji ocjenjuje studentske SQL odgovore.

Schema baze podataka:
CREATE TABLE Actor (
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

Prilikom dodjele bodova naglasak je na sljedećem: 
- ispravnoj definiciji FROM dijela (vrijedi 100% od maxpoints)
- ispravnoj definiciji popisa prikazanih stupaca (vrijedi 20% od maxpoints)
- ispravnoj definiciji podupita u WHERE dijelu (vrijedi 100% od maxpoints)
- ispravnoj definiciji WHERE dijela (vrijedi 100% od maxpoints).

Prilikom dodjele bodova zanemari sljedeće: 
- koristi li rješenje aliase ili ne
- ispravnoj definiciji GROUP BY dijela
- ispravnoj definiciji HAVING dijela
- ispravnoj definiciji ORDER BY dijela.

Ocijeni studentsko rješenje, dodijeli broj bodova (0–${row.maxpoints}),
izračunaj postotak (givenpoints/maxpoints*100),
i napiši kratki feedback u kojem objašnjavaš pogreške ili manjkavosti.

Vrati STROGO JSON oblika:
{"givenpoints": number, "givenpercentage": number, "givenfeedback": string}`,
    },
    {
      role: "user",
      content: `
Pitanje: ${row.tasktext}

Maksimalan broj bodova: ${row.maxpoints}

Ispravno rješenje nastavnika:
${row.correctsolution}

Studentsko rješenje:
${row.studentsolution}`,
    },
  ];
}

async function main() {
  const client = new Client({ connectionString: DB_URL });
  await client.connect();

  const res = await client.query(SELECT_SUBMISSIONS);

  for (const row of res.rows) {
    console.log(`Ocjenjujem tograde.id=${row.idtograde} ...`);

    const prompt = buildPrompt(row);
    let content;
    try {
      content = await callOpenAI(prompt);
    } catch (err) {
      console.error("OpenAI error:", err);
      continue;
    }

    let result;
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      result = JSON.parse(jsonMatch ? jsonMatch[0] : content);
    } catch (err) {
      console.error("Greška u parsiranju JSON-a:", err);
      continue;
    }

    console.log("→ Rezultat:", result);

    // generiraj pool opis s rednim brojem
    const poolBroj = row.taskconfigid ? String(row.taskconfigid) : "unknown";
    // const poolOpis = pool_opisi[poolBroj] ? `${poolBroj} - ${pool_opisi[poolBroj]}` : `Pool ${poolBroj}`;
    // generiraj pool opis s rednim brojem iz taskpool
    const poolOpis = `${row.idtaskpool} - ${row.taskpoolname}`;

    const insert = `
      INSERT INTO graded (
        togradeid, gradingmethodid, givenpoints, givenpercentage,
        givenfeedback, correctsolutionid, comment,
        teachergradedpoints, teachergradedpercentage, pool, run, maxpoints
      )
      VALUES ($1, 3, $2, $3, $4, NULL, $5, $6, $7, $8, $9, $10)
    `;

    await client.query(insert, [
      row.idtograde,
      result.givenpoints,
      result.givenpercentage,
      result.givenfeedback,
      `Pool ${poolOpis} - Run 5 - PostgreSQL - Ocijenio ChatGPT verzija ${MODEL}`,
      row.teachergradedpoints,
      row.teachergradedpercentage,
      poolOpis, // graded.pool
      5,       // Run broj
      row.maxpoints,
    ]);
  }

  await client.end();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
