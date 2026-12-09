// worker.model.js
import { Worker } from "worker_threads";

export class WorkerPool {
    constructor(workerPath, numberOfWorkers, running_shell, isGAMode = false, options = {}) {
        this.workerPath = workerPath;
        this.workers = [];
        this.freeWorkers = [];
        this.tasks = [];
        this.numberOfWorkers = numberOfWorkers;
        this.running_shell = running_shell;
        this.isGAMode = isGAMode;
        // Vremensko ogranicenje jednog taska u ms (0 = bez ogranicenja, staro ponasanje)
        this.taskTimeoutMs = Number.isFinite(options.taskTimeoutMs) && options.taskTimeoutMs > 0 ? options.taskTimeoutMs : 0;
        this.closing = false;

        for (let i = 0; i < this.numberOfWorkers; i++) {
            this.addNewWorker();
        }
    }

    addNewWorker() {
        const worker = new Worker(this.workerPath);

        worker.on("message", (result) => this.onWorkerMessage(worker, result));
        worker.on("error", (error) => this.onWorkerError(worker, error));
        worker.on("exit", (code) => this.onWorkerExit(worker, code));

        this.freeWorkers.push(worker);
        this.workers.push(worker);
        this.dispatch(); // ako u redu cekaju taskovi, novi worker ih preuzima
    }

    onWorkerMessage(worker, result) {
        // Poruka workera povucenog zbog timeouta se ignorira
        if (worker.retired) {
            return;
        }

        // Find the corresponding resolve function for this worker
        const task = worker.currentTask;
        if (task) {
            clearTimeout(task.timer);
            task.resolve(result);
            worker.currentTask = null;
        }

        // Worker je slobodan: preuzmi sljedeci task iz reda ako ga ima
        this.freeWorkers.push(worker);
        this.dispatch();
    }

    onWorkerError(worker, error) {
        if (this.running_shell == false && !this.isGAMode) {
            console.error(`[WorkerPool] Error in worker ${worker.threadId}:`, error);
        }

        if (worker.currentTask) {
            clearTimeout(worker.currentTask.timer);
            worker.currentTask.reject(error);

            if (this.running_shell == false && !this.isGAMode) {
                console.log(`[WorkerPool] Task rejected due to worker ${worker.threadId} error.`);
            }

            worker.currentTask = null;
        }
        // Zamjena workera obavlja se iskljucivo u onWorkerExit (nakon 'error' Node uvijek salje i 'exit'),
        // inace bi se pri jednom padu stvorila dva nova workera.
    }

    onWorkerExit(worker, code) {
        this.workers = this.workers.filter((w) => w !== worker);
        this.freeWorkers = this.freeWorkers.filter((w) => w !== worker);

        // Worker je izasao dok je obradivao task: odbij ga da promise ne ostane vjecno nerijesen
        if (worker.currentTask) {
            clearTimeout(worker.currentTask.timer);
            worker.currentTask.reject(new Error(`Worker exited with code ${code} while processing a task`));
            worker.currentTask = null;
        }

        // Tijekom gasenja (close) ne stvaraju se novi workeri
        if (this.closing) {
            return;
        }
        if (code !== 0 || worker.retired) {
            this.addNewWorker();
        }
    }

    runTask(taskData) {
        return new Promise((resolve, reject) => {
            this.tasks.push({ resolve, reject, taskData, timer: null });
            this.dispatch();
        });
    }

    // Dodjeljuje taskove iz reda slobodnim workerima
    dispatch() {
        while (this.freeWorkers.length > 0 && this.tasks.length > 0) {
            const worker = this.freeWorkers.pop();
            const task = this.tasks.shift();
            this.startTask(worker, task);
        }
    }

    startTask(worker, task) {
        worker.currentTask = task;

        if (this.running_shell == false && !this.isGAMode) {
            console.log(`[WorkerPool] Assigning task to worker ${worker.threadId}.`);
        }

        task.taskData.running_shell = this.running_shell;
        if (this.taskTimeoutMs > 0) {
            task.timer = setTimeout(() => this.onTaskTimeout(worker, task), this.taskTimeoutMs);
        }
        worker.postMessage(task.taskData);
    }

    onTaskTimeout(worker, task) {
        if (worker.currentTask !== task) {
            return; // task je u meduvremenu zavrsio
        }
        worker.currentTask = null;
        worker.retired = true; // kasne poruke ovog workera se ignoriraju
        task.reject(new Error(`Task timed out after ${this.taskTimeoutMs} ms`));
        // terminate() -> 'exit' s kodom 1 -> onWorkerExit stvara zamjenu
        worker.terminate().catch(() => {});
    }

    replaceWorker(worker) {
        if (this.running_shell == false && !this.isGAMode) {
            console.log(`[WorkerPool] Replacing worker ${worker.threadId}.`);
        }
        this.addNewWorker();
    }

    async close() {
        this.closing = true;
        if (this.running_shell == false && !this.isGAMode) {
            console.log(`[WorkerPool] Starting graceful shutdown of ${this.workers.length} workers...`);
        }

        // Step 1: Send shutdown signal to all workers and wait for current tasks to complete
        const shutdownPromises = this.workers.map(async (worker) => {
            return new Promise((resolve) => {
                // Set a timeout for graceful shutdown
                const shutdownTimeout = setTimeout(() => {
                    if (this.running_shell == false && !this.isGAMode) {
                        console.log(`[WorkerPool] Force terminating worker ${worker.threadId} (timeout)`);
                    }
                    worker.terminate().then(resolve).catch(resolve);
                }, 10000); // 10 second timeout

                // Listen for shutdown completion
                const onMessage = (message) => {
                    if (message.message === 'shutdown_complete') {
                        clearTimeout(shutdownTimeout);
                        worker.off('message', onMessage);
                        if (this.running_shell == false && !this.isGAMode) {
                            console.log(`[WorkerPool] Worker ${worker.threadId} shutdown gracefully`);
                }
                        worker.terminate().then(resolve).catch(resolve);
                    }
                };

                worker.on('message', onMessage);
                
                // Send shutdown signal
                try {
                    worker.postMessage({ action: 'shutdown' });
                } catch (error) {
                    // Worker might already be dead
                    clearTimeout(shutdownTimeout);
                    worker.off('message', onMessage);
                    resolve();
                }
            });
        });

        // Step 2: Wait for all workers to shut down
        try {
            await Promise.all(shutdownPromises);
            if (this.running_shell == false && !this.isGAMode) {
                console.log(`[WorkerPool] All workers shut down successfully`);
            }
        } catch (error) {
            console.error(`[WorkerPool] Error during worker shutdown:`, error);
        }

        // Step 3: Clear worker arrays
        this.workers = [];
        this.freeWorkers = [];
        this.tasks = [];
    }
}
