// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHistogram, performance, type RecordableHistogram } from 'node:perf_hooks';
import consola from 'consola';
import { envInt } from '../utils/envNumber';
import { onStall } from './stallProfiler';

const logger = consola.withTag('EventLoop');

export interface EventLoopLag {
  meanMs: number;
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
  stallsOverSecond: number;
  sinceMs: number;
}

const RESOLUTION_MS = 20;

let histogram: RecordableHistogram | null = null;
let startedAt = 0;
let stalls = 0;
let lastMax = 0;
let timer: NodeJS.Timeout | null = null;
let sampler: NodeJS.Timeout | null = null;
// Reset each second, so its max is the longest stall in that second alone.
let window: RecordableHistogram | null = null;

// Background work that says what it is doing, so a stall is logged beside it.
const activities: Array<() => string | null> = [];

export function registerStallActivity(describe: () => string | null): void {
  activities.push(describe);
}

function logStall(lateMs: number): void {
  const doing = activities
    .map((describe) => {
      try {
        return describe();
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  logger.warn(`Event loop stalled for ${lateMs}ms in the second before ${new Date().toISOString()}${doing.length ? `; ${doing.join('; ')}` : ''}`);
}

export function startEventLoopMonitor(): void {
  if (histogram) return;
  histogram = createHistogram();
  window = createHistogram();
  startedAt = Date.now();
  // Bun's monitorEventLoopDelay never records, so a timer records the time
  // between its own firings, as Node's monitor does.
  let last = performance.now();
  sampler = setInterval(() => {
    const now = performance.now();
    const lag = Math.max(1, Math.round((now - last) * 1e6));
    histogram?.record(lag);
    window?.record(lag);
    last = now;
  }, RESOLUTION_MS);
  sampler.unref?.();
  timer = setInterval(() => {
    if (!histogram) return;
    if (window) {
      const worst = Math.round(window.max / 1e6);
      window.reset();
      if (worst >= envInt('EVENT_LOOP_STALL_LOG_MS', 1000, 100)) {
        logStall(worst);
        onStall(worst);
      }
    }
    const max = histogram.max / 1e6;
    if (max > lastMax && max >= 1000) stalls += 1;
    lastMax = max;
  }, 1000);
  timer.unref?.();
}

export function eventLoopLag(): EventLoopLag | null {
  if (!histogram) return null;
  const ms = (value: number) => Math.round((value / 1e6) * 10) / 10;
  return {
    meanMs: ms(histogram.mean),
    p50Ms: ms(histogram.percentile(50)),
    p99Ms: ms(histogram.percentile(99)),
    maxMs: ms(histogram.max),
    stallsOverSecond: stalls,
    sinceMs: Date.now() - startedAt,
  };
}

export function stopEventLoopMonitor(): void {
  if (timer) clearInterval(timer);
  if (sampler) clearInterval(sampler);
  histogram = null;
  window = null;
  timer = null;
  sampler = null;
}
