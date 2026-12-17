/**
 * Runs equity calculations in a background Web Worker so the UI stays
 * responsive. Cancellation terminates the worker (a fresh one is created for
 * the next job), which stops even a long synchronous enumeration instantly.
 */
import type { EquityRequest, EquityResult } from '../engine/equity';
import { computeEquity } from '../engine/equity';

export interface EquityJob {
  promise: Promise<EquityResult>;
  cancel: () => void;
}

let seq = 0;

export function runEquity(req: EquityRequest, onProgress?: (f: number) => void): EquityJob {
  if (typeof Worker === 'undefined') {
    // fallback (tests / very old browsers): synchronous
    return { promise: Promise.resolve().then(() => computeEquity(req, { onProgress })), cancel: () => {} };
  }
  const worker = new Worker(new URL('./equity.worker.ts', import.meta.url), { type: 'module' });
  const id = ++seq;
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<EquityResult>((resolve, reject) => {
    rejectFn = reject;
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress?.(m.fraction);
      else if (m.type === 'done') { resolve(m.result); worker.terminate(); }
      else if (m.type === 'error') { reject(new Error(m.message)); worker.terminate(); }
    };
    worker.onerror = (e) => { reject(new Error(e.message || 'Worker error')); worker.terminate(); };
  });
  worker.postMessage({ id, req });
  return { promise, cancel: () => { worker.terminate(); rejectFn(new Error('Cancelled')); } };
}
