// IMPORT
import serviceConfig from "./config/env.config.js";
import { readConfigJson } from "./services/fileReaderService.js";
import PostgresDB from "./models/pg.model.js";
import { WorkerPool } from "./models/worker.model.js";
import { validateAndProcess, calculateMSE } from "./utils/prepareData.js";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

// GLOBALS
let globalPoints = [];
let PATH_TO_CONFIG = "./src/config/config.template.json";

// RabbitMQ Health Monitor - Optimized for high-capacity RabbitMQ
class RabbitMQMonitor {
    constructor() {
        this.failureCount = 0;
        this.successCount = 0;
        this.lastFailureTime = null;
        this.backoffDelay = 250; // Start with 250ms (even faster recovery)
        this.maxBackoffDelay = 15000; // Max 15 seconds (reduced from 30s)
        this.failureThreshold = 20; // Increased from 10 - allow more failures before backing off
        this.resetWindow = 120000; // 2 minutes - faster reset
    }

    recordSuccess() {
        this.successCount++;
        // Reset failure count on sustained success (optimized for high throughput)
        if (this.successCount >= 5) { // Reduced from 10 for faster recovery
            this.failureCount = Math.max(0, this.failureCount - 3); // More aggressive failure reduction
            if (this.failureCount === 0) {
                this.backoffDelay = 250;
            }
        }
    }

    recordFailure() {
        this.failureCount++;
        this.lastFailureTime = Date.now();
        
        // More gradual backoff since RabbitMQ has high capacity
        if (this.failureCount >= this.failureThreshold) {
            this.backoffDelay = Math.min(this.backoffDelay * 1.5, this.maxBackoffDelay); // Gentler exponential growth
        }
    }

    shouldBackoff() {
        return this.failureCount >= this.failureThreshold;
    }

    getBackoffDelay() {
        return this.backoffDelay;
    }

    getHealthStatus() {
        const total = this.failureCount + this.successCount || 1;
        const failureRate = this.failureCount / total;
        const isHealthy = this.failureCount < this.failureThreshold;
        
        return {
            isHealthy,
            failureCount: this.failureCount,
            successCount: this.successCount,
            failureRate: Math.round(failureRate * 100),
            backoffDelay: this.backoffDelay,
            shouldBackoff: this.shouldBackoff(),
            total
        };
    }

    async waitIfOverloaded(running_config_string) {
        if (this.shouldBackoff()) {
            const delay = this.getBackoffDelay();
            writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - RabbitMQ experiencing issues. Brief backoff for ${delay}ms.\n`);
            console.log(`⚠️  RabbitMQ backoff (${this.failureCount} failures). Waiting ${delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }

    // Reset counters periodically (optimized for high throughput)
    resetIfNeeded() {
        if (this.lastFailureTime && Date.now() - this.lastFailureTime > this.resetWindow) {
            this.failureCount = Math.max(0, this.failureCount - 10); // More aggressive reset
            this.backoffDelay = Math.max(250, this.backoffDelay * 0.7); // Faster recovery
        }
    }
}

const rabbitMQMonitor = new RabbitMQMonitor();

// FUNCTION: GetDataFromDatabase
// Dohvaća SVA rješenja (bez filtera poola/izvora). Skup, podjelu i doseg određuje konfiguracija + split datoteka.
async function getDataFromDatabase(pg) {
    const query = `
    SELECT task.idtask, taskpool.idtaskpool AS pool, task.tasksourceid,
           tograde.idtograde, tograde.studentsolution, task.correctsolution, 
           tograde.teacherfeedback, tograde.teachergradedpoints, task.maxpoints, task.taskcode, task.engineid
    FROM tograde
    INNER JOIN task ON tograde.taskid = task.idtask
    INNER JOIN taskconfig ON taskconfig.idtaskconfig = task.taskconfigid
    INNER JOIN taskpool ON taskpool.idtaskpool = taskconfig.taskpoolid
    WHERE tograde.studentsolution IS NOT NULL 
    ORDER BY tograde.idtograde ASC
  `;
    try {
        return await pg.executeQuery(query);
    } catch (error) {
        console.error("An error occurred in getDataFromDatabase:", error);
        throw error;
    }
}

// FUNCTION: DecodeCsvBuffer (prepoznaje UTF-8/UTF-16LE/UTF-16BE preko BOM oznake)
function decodeCsvBuffer(raw) {
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
        return raw.slice(2).toString("utf16le");
    }
    if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
        const swapped = Buffer.alloc(raw.length - 2);
        for (let i = 2; i + 1 < raw.length; i += 2) {
            swapped[i - 2] = raw[i + 1];
            swapped[i - 1] = raw[i];
        }
        return swapped.toString("utf16le");
    }
    let text = raw.toString("utf-8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // UTF-8 BOM
    return text;
}

// FUNCTION: LoadSplitFile (split_tasks.csv iz make_split.py)
// Otporno na CSV koji je nakon generiranja otvoren i ponovno spremljen u Excelu:
// prepoznaje zarez ili tocku-zarez kao razdjelnik, UTF-8/UTF-16, navodnike oko vrijednosti.
function loadSplitFile(splitFilePath) {
    const absPath = path.resolve(process.cwd(), splitFilePath);
    const raw = fs.readFileSync(absPath);
    const sha256 = crypto.createHash("sha256").update(raw).digest("hex");
    const text = decodeCsvBuffer(raw);
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
    const expectedCols = ["idtask", "pool", "tasksourceid", "n_solutions", "subset"];
    const stripQuotes = (x) => x.trim().replace(/^"(.*)"$/, "$1").trim();

    if (lines.length < 2) {
        throw new Error(`Split file ${absPath} has fewer than 2 lines (empty or header only).`);
    }
    let delimiter = null;
    for (const cand of [",", ";"]) {
        const cols = lines[0].split(cand).map(stripQuotes);
        if (cols.join(",") === expectedCols.join(",")) {
            delimiter = cand;
            break;
        }
    }
    if (!delimiter) {
        const actual = lines[0].length > 200 ? lines[0].slice(0, 200) + "..." : lines[0];
        throw new Error(
            `Split file ${absPath} must start with the header '${expectedCols.join(",")}' ` +
            `(comma or semicolon separated). Found instead: '${actual}'. ` +
            `This often happens when the file was opened and re-saved in Excel (which may switch the ` +
            `delimiter to ';' or the encoding to UTF-16 depending on locale). Re-export it from make_split.py ` +
            `and avoid saving it from Excel.`
        );
    }

    const map = new Map();
    for (const rawLine of lines.slice(1)) {
        const [idtask, pool, source, n, subset] = rawLine.split(delimiter).map(stripQuotes);
        if (subset !== "train" && subset !== "test") {
            throw new Error(`Split file: invalid subset '${subset}' for task ${idtask}.`);
        }
        if (map.has(idtask)) {
            throw new Error(`Split file: duplicate task ${idtask}.`);
        }
        map.set(idtask, { pool: Number(pool), source: Number(source), n: Number(n), subset });
    }
    return { map, sha256, absPath };
}

// FUNCTION: VerifyAgainstSplit
// Baza mora odgovarati onoj iz koje je split nastao: isti zadaci, isti pool/izvor, isti broj rješenja po zadatku.
function verifyAgainstSplit(data, split) {
    const dbCounts = new Map();
    const checkedMeta = new Set();
    const problems = [];
    for (const dt of data) {
        const id = String(dt.idtask); // bigint dolazi iz pg-a kao string
        dbCounts.set(id, (dbCounts.get(id) || 0) + 1);
        if (!checkedMeta.has(id)) {
            checkedMeta.add(id);
            const sp = split.map.get(id);
            if (sp && (sp.pool !== Number(dt.pool) || sp.source !== Number(dt.tasksourceid))) {
                problems.push(`task ${id}: pool/source in DB (${dt.pool}/${dt.tasksourceid}) differ from split (${sp.pool}/${sp.source})`);
            }
        }
    }
    for (const [id, count] of dbCounts) {
        const sp = split.map.get(id);
        if (!sp) {
            problems.push(`task ${id} (${count} solutions) exists in the database but not in the split file`);
        } else if (sp.n !== count) {
            problems.push(`task ${id}: database has ${count} solutions, split file expects ${sp.n}`);
        }
    }
    for (const id of split.map.keys()) {
        if (!dbCounts.has(id)) {
            problems.push(`task ${id} is in the split file but has no solutions in the database`);
        }
    }
    if (problems.length > 0) {
        const shown = problems.slice(0, 10).join("; ");
        throw new Error(`Database does not match the split file (${problems.length} problems): ${shown}${problems.length > 10 ? "; ..." : ""}`);
    }
}

// FUNCTION: WriteToLog
function writeToLog(message) {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    fs.appendFileSync(path.join(__dirname, "log.txt"), message);
}

// FUNCTION: Main - Improved with proper WorkerPool parallelism
async function main(_userConfigFilePath) {
    let workerPool = null;
    let pg = null;
    let results = []; // Declare results in the main scope
    let exitCode = 0; // 1 = fatalna greška (Python to vidi kao neuspjelu evaluaciju)
    
    // Determine if called from GA script (stdout should be clean JSON only)
    const args = process.argv.slice(2);
    const running_config_string = args[0] || 'default';
    const isGAMode = running_config_string.includes('config_');
    
    // Graceful shutdown handler
    const gracefulShutdown = async (signal) => {
        if (!isGAMode) {
            console.log(`\n[🛑] ${signal} received. Starting graceful shutdown...`);
        }
        
        try {
            if (workerPool) {
                if (!isGAMode) {
                    console.log("Cleaning up WorkerPool...");
                }
                await Promise.race([
                    workerPool.close(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('WorkerPool cleanup timeout')), 15000)
                    )
                ]);
                if (!isGAMode) {
                    console.log("WorkerPool cleanup completed");
                }
            }
            
            if (pg) {
                if (!isGAMode) {
                    console.log("Closing database connection...");
            }
                await Promise.race([
                    pg.closePool(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('Database cleanup timeout')), 5000)
                    )
                ]);
                if (!isGAMode) {
                    console.log("Database cleanup completed");
                }
            }
            
            if (!isGAMode) {
                console.log("Graceful shutdown completed");
            }
            process.exit(0);
        } catch (error) {
            console.error("Error during graceful shutdown:", error.message);
            process.exit(1);
            }
    };

    // Register signal handlers
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGUSR2', () => gracefulShutdown('SIGUSR2')); // for Nodemon

    try {
        writeToLog(`********************************************************************************************\n`);
        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - A new runner has been launched.\n`);

        // Config Path
        const config_path = args[1];
        if (config_path) {
            PATH_TO_CONFIG = config_path;
        }

        // RabbitMQ Configuration
        const { amqp, queue } = serviceConfig.rabbitMq;

        // Read and Validate SQL Files (configuration JSON)
        const taskConfigJson = readConfigJson(PATH_TO_CONFIG);

        // Postavke evaluacije: split datoteka + doseg (kategorije/institucije).
        // SAMPLE_SIZE više ne postoji: podaci se nikad ne uzorkuju (nikad nije ni bilo uzorkovanja u ovom kodu).
        const cfg = taskConfigJson[0];
        const datasetType = cfg.DATASET;
        const splitFilePath = cfg.SPLIT_FILE;
        const scopePools = Array.isArray(cfg.POOLS) ? cfg.POOLS.map(Number) : null;
        const scopeSources = Array.isArray(cfg.TASKSOURCES) ? cfg.TASKSOURCES.map(Number) : null;
        const scopeTasks = Array.isArray(cfg.TASKS) ? cfg.TASKS.map(Number) : null;
        const excludeNullTeacher = cfg.EXCLUDE_NULL_TEACHER !== false; // zadano: da
        const perSolutionOut = cfg.PER_SOLUTION_OUT || null;

        if (!["train", "test", "all"].includes(datasetType)) {
            throw new Error(`Invalid DATASET '${datasetType}'. Allowed values: 'train', 'test', 'all' ('validation' no longer exists).`);
        }
        if (!splitFilePath) {
            throw new Error("SPLIT_FILE is required in the configuration (path to split_tasks.csv).");
        }
        if (cfg.SAMPLE_SIZE !== undefined) {
            writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - WARNING: SAMPLE_SIZE is ignored (data is never subsampled).\n`);
        }

        const split = loadSplitFile(splitFilePath);
        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Split file: ${split.absPath} (${split.map.size} tasks, sha256=${split.sha256.slice(0, 12)}...)\n`);

        // Get Data from Database
        pg = new PostgresDB();
        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Fetching all records from database...\n`);
        const data = await getDataFromDatabase(pg);
        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Retrieved ${data.length} records from database.\n`);
        await pg.closePool();
        pg = null; // Mark as closed

        // Baza mora biti ona iz koje je split nastao (inace prekid)
        verifyAgainstSplit(data, split);

        // Odabir skupa: podskup splita (train/test/all) + doseg + izbacivanje neupotrebljivih redaka
        const dataset = [];
        let excludedNullTeacher = 0;
        let excludedBadMaxPoints = 0;
        for (const dt of data) {
            const sp = split.map.get(String(dt.idtask));
            if (datasetType !== "all" && sp.subset !== datasetType) continue;
            if (scopePools && !scopePools.includes(sp.pool)) continue;
            if (scopeSources && !scopeSources.includes(sp.source)) continue;
            if (scopeTasks && !scopeTasks.includes(Number(dt.idtask))) continue;
            if (excludeNullTeacher && Number.isNaN(parseFloat(dt.teachergradedpoints))) {
                excludedNullTeacher++;
                continue;
            }
            if (!(parseFloat(dt.maxpoints) > 0)) {
                excludedBadMaxPoints++;
                continue;
            }
            dataset.push(dt);
        }
        if (dataset.length === 0) {
            throw new Error(`Empty dataset for DATASET='${datasetType}', POOLS=${JSON.stringify(scopePools)}, TASKSOURCES=${JSON.stringify(scopeSources)}.`);
        }
        const nTasks = new Set(dataset.map((d) => String(d.idtask))).size;

        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Processing ${dataset.length} solutions from ${nTasks} tasks (DATASET=${datasetType}; excluded: ${excludedNullTeacher} without teacher points, ${excludedBadMaxPoints} bad maxpoints) with WorkerPool.\n`);

        // Initialize WorkerPool (fiksne postavke; prije su ovisile o SAMPLE_SIZE, a GA/PSO su uvijek dobivali 8/32)
        const __dirname = path.dirname(fileURLToPath(import.meta.url));
        const workerPath = path.resolve(__dirname, "worker.js");
        // WORKER_COUNT: koliko istovremenih zahtjeva runner šalje ocjenjivačkom lancu (zadano 8).
        // Veći broj ima smisla samo ako downstream servisi (brain/parser/static-analysis) imaju
        // dovoljno replika i host stroj ima slobodnog CPU-a/memorije; inače zahtjevi samo čekaju u redu.
        const workerCount = Number.isInteger(cfg.WORKER_COUNT) && cfg.WORKER_COUNT > 0 ? cfg.WORKER_COUNT : 8;
        const batchSize = Math.max(workerCount, 32);
        const logFrequency = 32;
        const taskLogFrequency = 32;
        // Vremensko ogranicenje jednog taska u ms (TASK_TIMEOUT_MS u konfiguraciji; 0 = bez ogranicenja; zadano 5 min).
        // Task koji prekoraci limit bilježi se kao 'error' (evaluacija postaje valid=false), a zaglavljeni worker se zamjenjuje.
        const taskTimeoutMs = Number.isFinite(cfg.TASK_TIMEOUT_MS) && cfg.TASK_TIMEOUT_MS >= 0 ? cfg.TASK_TIMEOUT_MS : 300000;

        workerPool = new WorkerPool(workerPath, workerCount, false, isGAMode, { taskTimeoutMs });

        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - WorkerPool initialized with ${workerCount} workers (task timeout ${taskTimeoutMs} ms).\n`);

        // Process tasks in batches
        console.time("Processing duration");

        if (!isGAMode) {
            console.log(`🚀 Processing ${dataset.length} solutions in batches of ${batchSize} with ${workerCount} workers`);
        }

        for (let i = 0; i < dataset.length; i += batchSize) {
            const batch = dataset.slice(i, i + batchSize);

            // Check RabbitMQ health and wait if overloaded
            rabbitMQMonitor.resetIfNeeded();
            await rabbitMQMonitor.waitIfOverloaded(running_config_string);

            const status = rabbitMQMonitor.getHealthStatus();
            if (i % logFrequency === 0) {
                if (!isGAMode) {
                    console.log(`📊 Progress: ${Math.min(i + batchSize, dataset.length)}/${dataset.length} | RabbitMQ: ${status.isHealthy ? '✅ HEALTHY' : '⚠️ ISSUES'} (${status.failureRate}% failure rate, ${status.total} total)`);
                }
                writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Progress: ${Math.min(i + batchSize, dataset.length)}/${dataset.length}, RabbitMQ Health: ${status.isHealthy ? 'HEALTHY' : 'ISSUES'} (${status.failureRate}% failure rate)\n`);
            }

            // Process batch with monitoring
            const batchPromises = batch.map((dt, index) => {
                const globalIndex = i + index;

                return workerPool.runTask({
                    ...dt,
                    amqp,
                    queue,
                    taskConfigJson,
                    isGAMode // Pass GA mode to worker
                }).then(result => {
                    rabbitMQMonitor.recordSuccess();
                    if (globalIndex % taskLogFrequency === 0) {
                        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Task ${globalIndex + 1}: Completed successfully.\n`);
                    }
                    return result;
                }).catch(error => {
                    rabbitMQMonitor.recordFailure();
                    writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Task ${globalIndex + 1}: Failed. Error: ${error.message}\n`);

                    // Neuspjeli task se VIŠE NE broji kao "ocjenjivač dao 0 bodova": oznacen je kao greška
                    return { message: "error", failed: true, errorReason: `rejected: ${error.message || error}` };
                });
            });

            // Wait for batch to complete (redoslijed rezultata odgovara redoslijedu u datasetu)
            const batchResults = await Promise.all(batchPromises);
            results.push(...batchResults);
        }

        if (!isGAMode) {
            console.timeEnd("Processing duration");
        }

        // Log final health status
        const finalStatus = rabbitMQMonitor.getHealthStatus();
        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - Final RabbitMQ Health: Success: ${finalStatus.successCount}, Failures: ${finalStatus.failureCount}, Rate: ${finalStatus.failureRate}%\n`);

        if (results.length !== dataset.length) {
            throw new Error(`Expected ${dataset.length} results but received ${results.length}.`);
        }

        if (!isGAMode) {
            console.log(`✅ Processing complete: ${results.length} results collected`);
        }

        // Klasifikacija svakog rezultata: ok / error (task nije obraden) / default (ocjenjivac nije vratio stvaran odgovor)
        const classified = results.map((r, i) => {
            let status = "ok";
            if (!r || r.message === "error" || r.failed === true || r.graderValue == null || Number.isNaN(parseFloat(r.graderValue))) {
                status = "error";
            } else if (r.defaulted === true) {
                status = "default";
            }
            return { dt: dataset[i], r, status };
        });
        const nError = classified.filter((c) => c.status === "error").length;
        const nDefault = classified.filter((c) => c.status === "default").length;

        // Zbroj razloga za 'default' i 'error' (worker.js -> defaultReason/errorReason), zapisano bez obzira na
        // isGAMode, jer su detaljni ispisi po tasku u worker.js/RabbitMQ granama iskljuceni u GA nacinu rada.
        for (const label of ["error", "default"]) {
            const matching = classified.filter((c) => c.status === label);
            if (matching.length === 0) continue;
            const counts = new Map();
            for (const { r } of matching) {
                const reasonRaw = label === "error" ? (r && r.errorReason) : (r && r.defaultReason);
                const key = reasonRaw ? String(reasonRaw) : (r ? "unknown (no reason reported)" : "no response object");
                counts.set(key, (counts.get(key) || 0) + 1);
            }
            const summary = [...counts.entries()].sort((a, b) => b[1] - a[1])
                .map(([reason, count]) => `${count}x ${reason}`).join(" | ");
            writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - ${label === "error" ? "Error" : "Default"} reasons (${matching.length} total): ${summary}\n`);
        }

        // MSE se racuna samo iz stvarnih odgovora ocjenjivaca (nema fallback vrijednosti)
        globalPoints = validateAndProcess(classified.filter((c) => c.status === "ok").map((c) => c.r));
        const nUsed = globalPoints.length;
        const mse = calculateMSE(globalPoints);
        if (mse === null) {
            // Prenosimo brojace i u grešku, da se odmah vidi je li dataset uopce dohvacen
            // i koliko je odgovora bilo error/default (obicno = infrastrukturni problem: RabbitMQ/ocjenjivac, ne baza/split).
            const diag = new Error(
                `MSE could not be calculated: no valid grader results ` +
                `(n_total=${dataset.length}, n_used=${nUsed}, n_error=${nError}, n_default=${nDefault}). ` +
                `Check that RabbitMQ and the grading consumer are running (see log.txt for per-task errors).`
            );
            diag.diagnostics = { n_total: dataset.length, n_used: nUsed, n_error: nError, n_default: nDefault, n_tasks: nTasks };
            throw diag;
        }
        const valid = nError === 0 && nDefault === 0 && nUsed === dataset.length;

        // Rezultat po rjesenju (za zavrsnu evaluaciju: klasterski bootstrap, razlaganje po kategoriji/instituciji)
        if (perSolutionOut) {
            const header = "idtograde,idtask,pool,tasksourceid,subset,status,actual,grader,maxpoints";
            const lines = classified.map(({ dt, r, status }) => [
                dt.idtograde, dt.idtask, dt.pool, dt.tasksourceid, split.map.get(String(dt.idtask)).subset, status,
                r && r.actualValue != null ? r.actualValue : "",
                r && r.graderValue != null ? r.graderValue : "",
                dt.maxpoints,
            ].join(","));
            fs.writeFileSync(path.resolve(process.cwd(), perSolutionOut), [header, ...lines].join("\n") + "\n");
        }

        writeToLog(`[${new Date().toISOString()}] - [${running_config_string}] - All tasks completed. MSE: ${mse} (valid=${valid}, used=${nUsed}/${dataset.length}, error=${nError}, default=${nDefault})\n`);
        writeToLog(`********************************************************************************************\n`);

        console.log(JSON.stringify({
            "MSE:": mse,
            valid,
            dataset: datasetType,
            n_total: dataset.length,
            n_used: nUsed,
            n_error: nError,
            n_default: nDefault,
            n_tasks: nTasks,
            n_excluded_null_teacher: excludedNullTeacher,
            n_excluded_bad_maxpoints: excludedBadMaxPoints,
            scope: { pools: scopePools, tasksources: scopeSources },
            split_sha256: split.sha256,
        }));

    } catch (error) {
        exitCode = 1;
        writeToLog(`[${new Date().toISOString()}] - Error in main: ${error}\n`);
        console.error("Main function error:", error);

        // Fatalna greška: nema MSE (Python to tretira kao neuspjelu evaluaciju), izlazni kod 1
        console.log(JSON.stringify({
            "MSE:": null,
            valid: false,
            error: error.message || "Unknown error",
            ...(error.diagnostics || {}),
        }));
    } finally {
        // Clean up WorkerPool with proper timeout and error handling
        if (workerPool) {
            try {
                if (!isGAMode) {
                    console.log("Starting WorkerPool cleanup...");
                }
                
                // Add timeout to prevent hanging
                await Promise.race([
                    workerPool.close(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('WorkerPool cleanup timeout')), 15000)
                    )
                ]);
                
                writeToLog(`[${new Date().toISOString()}] - WorkerPool closed successfully.\n`);
                if (!isGAMode) {
                    console.log("WorkerPool cleanup completed successfully");
                }
            } catch (closeError) {
                console.error("Error closing WorkerPool:", closeError.message);
                writeToLog(`[${new Date().toISOString()}] - Error closing WorkerPool: ${closeError.message}\n`);
                // Continue anyway - don't block the exit
            }
        }
        
        // Clean up database connection if still open
        if (pg) {
            try {
                if (!isGAMode) {
                    console.log("Closing database connection...");
                }
                await Promise.race([
                    pg.closePool(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('Database cleanup timeout')), 5000)
                    )
                ]);
                if (!isGAMode) {
                    console.log("Database cleanup completed");
                }
            } catch (dbError) {
                console.error("Error closing database:", dbError.message);
            }
        }
        
        if (!isGAMode) {
            console.log("All cleanup completed. Exiting...");
    }
    process.exit(exitCode);
    }
}

main("./config.yml");
