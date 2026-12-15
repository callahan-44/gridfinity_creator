import type { Project } from '../core/types';

// One place holds the project. Everything changes it through update(), so
// autosave, undo and both views just subscribe.

const HISTORY_LIMIT = 100;
/** Edits with the same key within this window (typing in one field) share one undo step. */
const COALESCE_MS = 800;

let current: Project;
let past: Project[] = [];
let future: Project[] = [];
let lastKey: string | null = null;
let lastAt = 0;
const subscribers = new Set<(p: Project) => void>();

export function initStore(p: Project): void {
  current = p;
  past = [];
  future = [];
  lastKey = null;
}

export function getProject(): Project {
  return current;
}

export function subscribe(fn: (p: Project) => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

function notify(): void {
  for (const fn of subscribers) fn(current);
}

export function update(next: Project, coalesceKey?: string): void {
  const now = Date.now();
  const merge = coalesceKey !== undefined && coalesceKey === lastKey && now - lastAt < COALESCE_MS && past.length > 0;
  if (!merge) {
    past.push(current);
    if (past.length > HISTORY_LIMIT) past.shift();
  }
  lastKey = coalesceKey ?? null;
  lastAt = now;
  future = [];
  current = next;
  notify();
}

/** Copies the project, lets fn change the copy, and stores it. Snapshots stay immutable for undo. */
export function edit(fn: (draft: Project) => void, coalesceKey?: string): void {
  const draft = structuredClone(current);
  fn(draft);
  update(draft, coalesceKey);
}

export function canUndo(): boolean {
  return past.length > 0;
}
export function canRedo(): boolean {
  return future.length > 0;
}

export function undo(): void {
  const prev = past.pop();
  if (!prev) return;
  future.push(current);
  current = prev;
  lastKey = null;
  notify();
}

export function redo(): void {
  const next = future.pop();
  if (!next) return;
  past.push(current);
  current = next;
  lastKey = null;
  notify();
}
