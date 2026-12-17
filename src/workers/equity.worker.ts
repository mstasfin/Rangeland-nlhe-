/// <reference lib="webworker" />
import { computeEquity, EquityRequest } from '../engine/equity';

self.onmessage = (e: MessageEvent<{ id: number; req: EquityRequest }>) => {
  const { id, req } = e.data;
  let last = 0;
  try {
    const res = computeEquity(req, {
      onProgress: (f) => {
        const now = Date.now();
        if (now - last > 80 || f >= 1) { last = now; (self as unknown as Worker).postMessage({ id, type: 'progress', fraction: f }); }
      },
    });
    (self as unknown as Worker).postMessage({ id, type: 'done', result: res });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, type: 'error', message: (err as Error).message });
  }
};
