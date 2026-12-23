import { analyzeSong } from '../lib/songMap.ts';
import { analyzeVocals } from '../lib/wordMatch.ts';

export type SongJob =
  | { kind: 'song'; samples: Float32Array; sampleRate: number }
  | { kind: 'vocals'; left: Float32Array; right: Float32Array; sampleRate: number };

const reply = self as unknown as Worker;

self.onmessage = async (event: MessageEvent<{ id: number; job: SongJob }>) => {
  const { id, job } = event.data;

  try {
    if (job.kind === 'song') {
      const map = analyzeSong(job.samples, job.sampleRate);
      reply.postMessage({ id, result: map }, [
        map.beats.buffer,
        map.levels.values.buffer,
        map.hits.times.buffer,
        map.hits.strengths.buffer,
      ]);
    } else {
      const track = await analyzeVocals(job.left, job.right, job.sampleRate);
      reply.postMessage({ id, result: track }, [track.onset.buffer]);
    }
  } catch (error) {
    reply.postMessage({ id, error: String(error) });
  }
};

reply.postMessage({ ready: true });
