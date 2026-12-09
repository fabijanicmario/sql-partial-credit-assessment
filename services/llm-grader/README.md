# LLM grader

Scripts that graded the submissions with LLMs and wrote the results to the `graded` table of the
grading database (`databases/grading_db_schema_postgresql.sql`). They read `DATABASE_URL` and the
API key (`OPENROUTER_API_KEY` or `OPENAI_API_KEY`) from `.env`.

| Runs | Paper | Model | Prompt | Script |
|---|---|---|---|---|
| 63, 66, 65 + 7063, 7066, 7065, 7001 | Table 5 | Gemini 3.1 Pro, Claude Opus 4.6, DeepSeek-V4-Pro, GPT-4.1 | baseline | `grade_baseline.js` (header lists the per-run settings) |
| 1 | Table 6 | GPT-4.1 | baseline | `grade_gpt41_openai.js` (without schema and clause instructions) |
| 2–3, 4–5, 6–7 | Table 6 | GPT-4.1 | + schema + grading instructions / + clause weights / + assessment criteria and partial-credit ranges | `grade_gpt41_openai.js` (preserved state: run 5, FER pool 9); prompts of runs 2–3 and 6–7 in S1, Section S3.4 |
| 50001 (FER), 500 (ABU) | Tables 6–8, hybrids | DeepSeek-V4-Pro | + schema + general instructions (configuration 8–9) | `grade_deepseek_schema.js` |

Notes:

* The GPT-4.1 prompts and the baseline prompt are in Croatian; the DeepSeek prompt is in English
  and asks for feedback in Croatian.
* The Streamflix DDL embedded in the prompts lists 23 of the 25 tables (`packparam` and `payment`
  are missing). No FER reference solution or submission uses these two tables.
* `grade_deepseek_schema.js` takes `SCHEMA_SOURCE` (1 = FER/PostgreSQL, 2 = ABU/SQL Server),
  `RUN_NUMBER` and `BATCH_LIMIT` from the environment; see [docs/getting-started.md](../../docs/getting-started.md), step 8.
* The arbiter of hybrid method 3 is in `../llm-arbiter`.
