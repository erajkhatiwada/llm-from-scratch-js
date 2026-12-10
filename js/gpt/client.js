// The page's side of the training worker: send commands, get answers back as promises.

export class Trainer {
  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.listeners = {};
    this.pending = new Map();
    this.nextId = 1;
    this.worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'reply') {
        const p = this.pending.get(msg.requestId);
        this.pending.delete(msg.requestId);
        if (!p) return;
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
        return;
      }
      for (const fn of this.listeners[msg.type] || []) fn(msg);
    };
    this.worker.onerror = (e) => {
      for (const fn of this.listeners.error || []) fn({ message: e.message });
    };
  }

  on(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }

  send(type, payload = {}) {
    this.worker.postMessage({ type, ...payload });
  }

  // Stop the worker for good. Anything still waiting for an answer gets an error.
  terminate() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('Training was reset'));
    this.pending.clear();
  }

  request(type, payload = {}) {
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.worker.postMessage({ type, requestId, ...payload });
    });
  }
}
