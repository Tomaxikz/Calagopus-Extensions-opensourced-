import type { SongJob } from '../workers/songWorker.ts';
import { analyzeSongAsync, type SongMap } from './songMap.ts';
import { analyzeVocals, type VocalTrack } from './wordMatch.ts';

type Reply = { ready: true } | { id: number; result: SongMap | VocalTrack } | { id: number; error: string };

interface Waiting {
  resolve: (result: SongMap | VocalTrack) => void;
  reject: (error: Error) => void;
  onWorkerFailure: () => void;
}

let worker: Worker | null = null;
let ready: Promise<boolean> | null = null;
let broken = false;
let serial = 0;
const waiting = new Map<number, Waiting>();

const aborted = () => new DOMException('Aborted', 'AbortError');

const stopWorker = () => {
  worker?.terminate();
  worker = null;
  ready = null;
};

const breakWorker = () => {
  broken = true;
  stopWorker();
  const jobs = [...waiting.values()];
  waiting.clear();
  for (const job of jobs) {
    job.onWorkerFailure();
  }
};

const getWorker = async () => {
  if (broken || typeof Worker === 'undefined') {
    return null;
  }

  if (!worker) {
    try {
      const created = new Worker(new URL('../workers/songWorker.ts', import.meta.url), {
        type: 'module',
        name: 'song-analysis',
      });
      ready = new Promise<boolean>((resolve) => {
        created.onmessage = ({ data }: MessageEvent<Reply>) => {
          if ('ready' in data) {
            resolve(true);
            return;
          }

          const job = waiting.get(data.id);
          if (!job) {
            return;
          }

          waiting.delete(data.id);
          if ('result' in data) {
            job.resolve(data.result);
          } else {
            job.reject(new Error(data.error));
          }
        };
        const failed = () => {
          resolve(false);
          if (worker === created) {
            breakWorker();
          }
        };
        created.onerror = failed;
        created.onmessageerror = failed;
      });
      worker = created;
    } catch {
      broken = true;
      return null;
    }
  }

  const target = worker;
  return (await ready) && worker === target ? target : null;
};

const run = async <T extends SongMap | VocalTrack>(
  job: SongJob,
  handOver: Transferable[],
  analyzeLocally: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  if (signal?.aborted) {
    throw aborted();
  }

  const target = await getWorker();
  if (signal?.aborted) {
    throw aborted();
  }
  if (!target || target !== worker) {
    return analyzeLocally();
  }

  const id = ++serial;
  const cancel = () => {
    const pending = waiting.get(id);
    if (!pending) {
      return;
    }

    waiting.delete(id);
    pending.reject(aborted());
    if (!waiting.size && worker === target) {
      stopWorker();
    }
  };

  const result = new Promise<T>((resolve, reject) => {
    waiting.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
      onWorkerFailure: () => {
        if (handOver.length) {
          reject(new Error('Song analysis stopped'));
        } else {
          resolve(analyzeLocally());
        }
      },
    });
    signal?.addEventListener('abort', cancel, { once: true });

    try {
      target.postMessage({ id, job }, handOver);
    } catch {
      waiting.delete(id);
      resolve(analyzeLocally());
    }
  });

  return result.finally(() => signal?.removeEventListener('abort', cancel));
};

export const analyzeSongInBackground = (samples: Float32Array, sampleRate: number, signal?: AbortSignal, keep = true) =>
  run<SongMap>(
    { kind: 'song', samples, sampleRate },
    keep ? [] : [samples.buffer],
    () => analyzeSongAsync(samples, sampleRate, signal),
    signal,
  );

export const analyzeVocalsInBackground = (
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  signal?: AbortSignal,
) =>
  run<VocalTrack>(
    { kind: 'vocals', left, right, sampleRate },
    [],
    () => analyzeVocals(left, right, sampleRate, signal),
    signal,
  );
