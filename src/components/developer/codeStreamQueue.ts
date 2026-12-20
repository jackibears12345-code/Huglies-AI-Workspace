export interface CodeStreamCallbacks {
  onActivate: (path: string, language: string) => void;
  onProgress: (
    path: string,
    language: string,
    text: string,
    lines: number,
    elapsedSec: number,
  ) => void;
  onFinishFile: (
    path: string,
    language: string,
    finalContent: string,
    durationSec: number,
  ) => void;
}

interface QueuedFileItem {
  path: string;
  language: string;
  targetContent: string;
  displayedLen: number;
  serverDone: boolean;
  startedAt: number | null;
  completed: boolean;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) {
    i++;
  }
  return i;
}

export class CodeStreamQueue {
  private queue: QueuedFileItem[] = [];
  private activeIdx = 0;
  private timerId: number | null = null;
  private pauseUntilMs = 0;
  private drainResolvers: Array<() => void> = [];
  private callbacks: CodeStreamCallbacks;

  constructor(callbacks: CodeStreamCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureEntry(path: string, language: string): QueuedFileItem {
    let entry = this.queue.find((q) => q.path === path);
    if (!entry) {
      entry = {
        path,
        language,
        targetContent: '',
        displayedLen: 0,
        serverDone: false,
        startedAt: null,
        completed: false,
      };
      this.queue.push(entry);
    } else if (language && !entry.language) {
      entry.language = language;
    }
    return entry;
  }

  pushStart(path: string, language: string) {
    if (!path) return;
    this.ensureEntry(path, language);
    this.startTimer();
  }

  pushDelta(path: string, language: string, fullContent: string) {
    if (!path) return;
    const entry = this.ensureEntry(path, language);
    const normalized = fullContent.replace(/\r\n/g, '\n');
    if (entry.displayedLen > 0) {
      const prefixLen = commonPrefixLength(
        entry.targetContent.slice(0, entry.displayedLen),
        normalized,
      );
      entry.displayedLen = Math.min(entry.displayedLen, prefixLen);
    }
    entry.targetContent = normalized;
    this.startTimer();
  }

  pushDone(path: string, language: string, finalContent: string) {
    if (!path) return;
    const entry = this.ensureEntry(path, language);
    const normalized = finalContent.replace(/\r\n/g, '\n');
    if (entry.displayedLen > 0) {
      const prefixLen = commonPrefixLength(
        entry.targetContent.slice(0, entry.displayedLen),
        normalized,
      );
      entry.displayedLen = Math.min(entry.displayedLen, prefixLen);
    }
    entry.targetContent = normalized;
    entry.serverDone = true;
    this.startTimer();
  }

  reset() {
    this.stopTimer();
    this.queue = [];
    this.activeIdx = 0;
    this.pauseUntilMs = 0;
  }

  dispose() {
    this.stopTimer();
    this.resolveDrainers();
    this.queue = [];
    this.activeIdx = 0;
  }

  waitForDrain(): Promise<void> {
    if (this.isDrained()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.drainResolvers.push(resolve);
      this.startTimer();
    });
  }

  private isDrained(): boolean {
    if (this.queue.length === 0) return true;
    return this.queue.every((q) => q.completed);
  }

  private resolveDrainers() {
    const resolvers = this.drainResolvers.splice(0, this.drainResolvers.length);
    for (const r of resolvers) r();
  }

  private startTimer() {
    if (this.timerId !== null) return;
    this.tick();
    if (!this.isDrained()) {
      this.timerId = window.setInterval(() => this.tick(), 24);
    }
  }

  private stopTimer() {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private tick() {
    const now = Date.now();
    if (now < this.pauseUntilMs) return;

    while (this.activeIdx < this.queue.length && this.queue[this.activeIdx].completed) {
      this.activeIdx++;
    }

    if (this.activeIdx >= this.queue.length) {
      if (this.isDrained()) {
        this.stopTimer();
        this.resolveDrainers();
      }
      return;
    }

    const item = this.queue[this.activeIdx];

    if (item.startedAt === null) {
      item.startedAt = now;
      this.callbacks.onActivate(item.path, item.language);
      this.callbacks.onProgress(item.path, item.language, '', 1, 0);
    }

    const remaining = item.targetContent.length - item.displayedLen;
    if (remaining > 0) {
      const step = Math.max(6, Math.min(26, Math.ceil(remaining / 55)));
      item.displayedLen = Math.min(item.targetContent.length, item.displayedLen + step);
      const visible = item.targetContent.slice(0, item.displayedLen);
      const lineCount = visible ? visible.split('\n').length : 1;
      const elapsedSec = Math.floor((now - item.startedAt) / 1000);
      this.callbacks.onProgress(item.path, item.language, visible, lineCount, elapsedSec);
      return;
    }

    if (item.serverDone && item.displayedLen >= item.targetContent.length) {
      item.completed = true;
      const durationSec = Math.max(1, Math.round((now - item.startedAt) / 1000));
      this.callbacks.onFinishFile(item.path, item.language, item.targetContent, durationSec);
      this.activeIdx++;
      this.pauseUntilMs = now + 260;

      if (this.isDrained()) {
        this.stopTimer();
        this.resolveDrainers();
      }
    }
  }
}
