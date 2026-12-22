import type { EventEmitter } from 'node:events';

export function stopSignal(emitter: EventEmitter): AbortSignal {
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM']) {
    emitter.once(name, () => controller.abort(name));
  }
  return controller.signal;
}
