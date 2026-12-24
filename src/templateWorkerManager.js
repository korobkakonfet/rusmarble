import { profiler } from './profiler.js';

const TEMPLATE_PIXEL_WORKER_SOURCE = typeof __TEMPLATE_PIXEL_WORKER_SOURCE__ !== 'undefined'
  ? __TEMPLATE_PIXEL_WORKER_SOURCE__
  : '';

// Every working worker takes 40-50 MB, so there are few of them.
const DEFAULT_TEMPLATE_WORKER_POOL_SIZE = Math.min(
  3,
  Math.max(1, (typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency)) ? navigator.hardwareConcurrency - 1 : 1)
);

/** A worker that was sent this much is ended once it has nothing to do, see renewWorkers. */
const WORKER_RENEW_AFTER_BYTES = 16 * 1024 * 1024;
/** Workers used for drawing and counting tiles; only building a template uses all of them. */
const VIEW_WORKERS = Math.min(2, DEFAULT_TEMPLATE_WORKER_POOL_SIZE);
/** An idle worker still holds tens of MB; starting one again takes a few ms. */
const WORKER_IDLE_MS = 10_000;

const supportsTransferableArrayBuffer = () => {
  try {
    const channel = new MessageChannel();
    const buffer = new ArrayBuffer(1);
    channel.port1.postMessage(buffer, [buffer]);
    return buffer.byteLength === 0;
  } catch (_) {
    return false;
  }
};

export const isTemplateWorkerRuntimeSupported = () => (
  typeof Worker !== 'undefined'
  && typeof Blob !== 'undefined'
  && typeof URL !== 'undefined'
  && typeof URL.createObjectURL === 'function'
  && typeof OffscreenCanvas !== 'undefined'
  && supportsTransferableArrayBuffer()
  && typeof TEMPLATE_PIXEL_WORKER_SOURCE === 'string'
  && TEMPLATE_PIXEL_WORKER_SOURCE.trim().length > 0
);

class TemplateWorkerManager {
  constructor() {
    this.supported = null;
    this.failed = false;
    this.url = null;
    this.workers = [];
    this.queue = [];
    this.jobs = new Map();
    this.nextJobId = 1;
    this.cancelledGenerations = new Set();
  }

  canUseWorkers() {
    // Escape hatch for diagnosing worker-specific breakage from the page console:
    //   document.head.__bmDisableWorkers = true  (then pan or toggle a template to re-render)
    // On document.head, not window — @grant sandboxes the script in its own window, which the
    // page's console cannot reach.
    if (typeof document !== 'undefined' && document.head?.['__bmDisableWorkers'] === true) return false;
    if (this.failed) return false;
    if (this.supported === null) {
      this.supported = isTemplateWorkerRuntimeSupported();
    }
    return this.supported;
  }

  /** How many jobs can actually run at once. Callers that split work into independent batches
   * use this to size their dispatch window: queueing more than this just buffers in `queue`,
   * while queueing fewer leaves workers idle.
   */
  getPoolSize() {
    return DEFAULT_TEMPLATE_WORKER_POOL_SIZE;
  }

  /** Stable worker index for a key, for jobs that rely on state a particular worker keeps
   * (e.g. resident chunk samples). Pass it to runTask as `slot`.
   */
  getSlotForKey(key) {
    const text = String(key);
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    }
    return (hash >>> 0) % VIEW_WORKERS;
  }

  /** Bumped whenever the pool is torn down, so callers can drop anything they believe a worker holds. */
  getPoolEpoch() {
    return this.poolEpoch || 0;
  }

  cancelGeneration(generation) {
    if (!generation) return;
    this.cancelledGenerations.add(generation);
    this.queue = this.queue.filter((job) => {
      if (job.generation !== generation) return true;
      this.jobs.delete(job.id);
      job.reject?.(new Error('Template worker job cancelled.'));
      return false;
    });
  }

  async runTask(type, payload, { transferList = [], generation = null, slot = null } = {}) {
    if (!this.canUseWorkers()) {
      return null;
    }
    try {
      this.ensurePool();
    } catch (_) {
      this.failed = true;
      return null;
    }
    if (generation && this.cancelledGenerations.has(generation)) {
      return null;
    }
    const t0 = performance.now();
    return new Promise((resolve, reject) => {
      const id = this.nextJobId++;
      const wrappedResolve = (result) => {
        profiler.record(`worker:${type}`, performance.now() - t0);
        resolve(result);
      };
      const pinnedSlot = Number.isInteger(slot) && slot >= 0 ? slot % DEFAULT_TEMPLATE_WORKER_POOL_SIZE : null;
      const job = { id, type, payload, transferList, generation, slot: pinnedSlot, resolve: wrappedResolve, reject };
      this.jobs.set(id, job);
      this.queue.push(job);
      this.pumpQueue();
    });
  }

  ensurePool() {
    if (this.workers.length) return;
    this.url = URL.createObjectURL(new Blob([TEMPLATE_PIXEL_WORKER_SOURCE], { type: 'text/javascript' }));
    for (let index = 0; index < DEFAULT_TEMPLATE_WORKER_POOL_SIZE; index++) {
      const slot = { worker: null, busy: false, jobId: null, renew: false, receivedBytes: 0, idleTimer: null };
      this.workers.push(slot);
    }
  }

  /** Ends every worker, busy ones once their job is done; the next job starts a fresh one. What a
   * worker was sent stays in memory until its own garbage collection, which can lag by hundreds of
   * MB; ending the worker gives all of it back. The new ones start without resident samples.
   */
  renewWorkers() {
    if (!this.workers.length) return;
    this.poolEpoch = (this.poolEpoch || 0) + 1;
    for (const slot of this.workers) {
      if (slot.busy) slot.renew = true;
      else this.stopWorker(slot);
    }
  }

  stopWorker(slot) {
    clearTimeout(slot.idleTimer);
    slot.worker?.terminate();
    slot.worker = null;
    slot.renew = false;
    slot.receivedBytes = 0;
  }

  /** A worker outside the pool, for one job that keeps state between calls. End it when done.
   * @returns {{run: (type: string, payload: object, transferList?: Transferable[]) => Promise<any>, end: () => void}|null}
   */
  startPrivateWorker() {
    if (!this.canUseWorkers()) return null;
    this.ensurePool();
    const worker = new Worker(this.url);
    let current = null;
    worker.onmessage = ({ data }) => {
      if (data?.ok) current?.resolve(data.result);
      else current?.reject(new Error(data?.error || 'Template worker failed.'));
    };
    worker.onerror = (event) => current?.reject(new Error(event?.message || 'Template worker crashed.'));
    return {
      run: (type, payload, transferList = []) => new Promise((resolve, reject) => {
        current = { resolve, reject };
        worker.postMessage({ id: 0, type, payload }, transferList);
      }),
      end: () => worker.terminate(),
    };
  }

  startWorker(slot) {
    const worker = new Worker(this.url);
    slot.worker = worker;
    worker.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const job = this.jobs.get(id);
      this.jobs.delete(id);
      slot.busy = false;
      slot.jobId = null;
      if (job) {
        if (job.generation && this.cancelledGenerations.has(job.generation)) {
          job.resolve(null);
        } else if (ok) {
          job.resolve(result);
        } else {
          job.reject(new Error(error || 'Template worker failed.'));
        }
      }
      if (slot.renew) this.stopWorker(slot);
      this.pumpQueue();
      if (slot.busy || !slot.worker) return;
      // Samples it kept resident are sent again when its successor reports them missing.
      if (slot.receivedBytes >= WORKER_RENEW_AFTER_BYTES) this.stopWorker(slot);
      else slot.idleTimer = setTimeout(() => this.stopWorker(slot), WORKER_IDLE_MS);
    };
    worker.onerror = (event) => {
      const job = slot.jobId ? this.jobs.get(slot.jobId) : null;
      if (job) {
        this.jobs.delete(slot.jobId);
        job.reject(new Error(event?.message || 'Template worker crashed.'));
      }
      slot.busy = false;
      slot.jobId = null;
      this.failed = true;
      this.destroyPool();
    };
  }

  pumpQueue() {
    if (!this.workers.length) return;
    for (let slotIndex = 0; slotIndex < this.workers.length; slotIndex++) {
      const slot = this.workers[slotIndex];
      if (slot.busy) continue;
      // First queued job this worker may take: unpinned, or pinned to this worker. Cancelled jobs
      // are dropped on the way without giving up the free worker.
      let nextJob = null;
      for (let queueIndex = 0; queueIndex < this.queue.length;) {
        const job = this.queue[queueIndex];
        if (job.generation && this.cancelledGenerations.has(job.generation)) {
          this.queue.splice(queueIndex, 1);
          this.jobs.delete(job.id);
          job.resolve(null);
          continue;
        }
        const allowed = job.slot === null
          ? slotIndex < VIEW_WORKERS || job.type === 'buildTemplateChunkBatch'
          : job.slot === slotIndex;
        if (allowed) {
          this.queue.splice(queueIndex, 1);
          nextJob = job;
          break;
        }
        queueIndex++;
      }
      if (!nextJob) continue;
      clearTimeout(slot.idleTimer);
      if (!slot.worker) this.startWorker(slot);
      slot.busy = true;
      slot.jobId = nextJob.id;
      // Template building reuses its buffers, so those do not pile up in the worker.
      if (nextJob.type !== 'buildTemplateChunkBatch') {
        for (const item of nextJob.transferList ?? []) slot.receivedBytes += item?.byteLength || 0;
      }
      slot.worker.postMessage(
        {
          id: nextJob.id,
          type: nextJob.type,
          payload: nextJob.payload,
        },
        Array.isArray(nextJob.transferList) ? nextJob.transferList : []
      );
    }
  }

  destroyPool() {
    this.poolEpoch = (this.poolEpoch || 0) + 1;
    this.workers.forEach((slot) => {
      this.stopWorker(slot);
    });
    this.workers = [];
    if (this.url) {
      try {
        URL.revokeObjectURL(this.url);
      } catch (_) {}
    }
    this.url = null;
  }
}

export const templateWorkerManager = new TemplateWorkerManager();
