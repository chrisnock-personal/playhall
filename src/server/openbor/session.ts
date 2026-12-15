// OpenBOR spike (phase 3, #7): keeps track of what the runner started and
// stops it in a fixed order, so nothing (Xvfb, the engine, the capture or the
// audio sink) is left running. Pure logic: children are passed in, so the tests
// use fake ones. run-spike.ts wires it to real processes and signals.

import type { EventEmitter } from 'node:events';

// The part of ChildProcess this module uses.
export interface ChildLike extends EventEmitter {
  readonly pid?: number;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface Stoppable {
  readonly name: string;
  // Graceful stop. May wait for the process to exit.
  stop(): Promise<void>;
  // Synchronous last resort, used from process 'exit', where nothing async runs.
  stopNow(): void;
}

// How long a child gets after SIGTERM before it is killed.
export const GRACE_MS = 3000;

// Wraps a child process. A child that never spawned (pid undefined) or has
// already exited is never signalled.
export function childStoppable(name: string, child: ChildLike, graceMs: number = GRACE_MS): Stoppable {
  let exited = false;
  const exitedSignal = new Promise<void>((resolve) => {
    child.once('exit', () => {
      exited = true;
      resolve();
    });
  });
  const alive = (): boolean => !exited && child.pid !== undefined;
  // Resolves true if the child exits within ms, false if the time runs out.
  const exitWithin = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      void exitedSignal.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });

  return {
    name,
    async stop(): Promise<void> {
      if (!alive()) return;
      child.kill('SIGTERM');
      if (await exitWithin(graceMs)) return;
      if (alive()) child.kill('SIGKILL');
      await exitWithin(graceMs);
    },
    stopNow(): void {
      if (alive()) child.kill('SIGKILL');
    },
  };
}

export interface SessionOptions {
  log: (line: string) => void;
  // Runs first on stop, before any resource: releases held keys while Xvfb is still up.
  beforeStop?: () => Promise<void>;
}

// Holds the resources in start order and stops them in reverse, so the last
// thing started (the capture) stops first and the first (the audio sink) last.
export class Session {
  private readonly resources: Stoppable[] = [];
  private stopping: Promise<void> | null = null;

  constructor(private readonly options: SessionOptions) {}

  // True once stop() has been called. Exit handlers check it so that a child
  // exiting during a shutdown does not start a second one.
  get isStopping(): boolean {
    return this.stopping !== null;
  }

  add<T extends Stoppable>(resource: T): T {
    this.resources.push(resource);
    return resource;
  }

  // Idempotent: every caller gets the same promise, so each resource is stopped once.
  stop(): Promise<void> {
    this.stopping ??= this.runStop();
    return this.stopping;
  }

  // Synchronous, for process 'exit'. Kills whatever is still running.
  stopNow(): void {
    for (const resource of [...this.resources].reverse()) {
      try {
        resource.stopNow();
      } catch (err) {
        this.options.log(`${resource.name} could not be stopped: ${(err as Error).message}`);
      }
    }
  }

  private async runStop(): Promise<void> {
    if (this.options.beforeStop) {
      try {
        await this.options.beforeStop();
      } catch (err) {
        this.options.log(`Releasing keys failed: ${(err as Error).message}`);
      }
    }
    for (const resource of [...this.resources].reverse()) {
      try {
        await resource.stop();
      } catch (err) {
        // One failure must not keep the others running.
        this.options.log(`${resource.name} did not stop cleanly: ${(err as Error).message}`);
      }
    }
  }
}
