// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { RedisClient as Client } from 'bun';
const { RedisClient }: typeof import('bun') = require('bun');
const consola: any = require('consola');
const logger = consola.withTag('Redis');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// A short retry budget fails commands quickly while Redis is down; once Bun
// gives up, reconnect() keeps trying in the background until shutdown.
const redis: Client = new RedisClient(REDIS_URL, { maxRetries: 3 });

let closing = false;
let attempts = 0;
let timer: NodeJS.Timeout | null = null;

function reconnect(): void {
  if (closing || timer) return;
  timer = setTimeout(() => {
    timer = null;
    redis.connect().catch(() => reconnect());
  }, Math.min(++attempts * 50, 2000));
  timer.unref?.();
}

redis.onconnect = () => {
  attempts = 0;
  logger.debug('Redis client connected.');
};
redis.onclose = (error: Error) => {
  if (closing) return;
  if (attempts === 0) logger.error('Redis Client Error:', error);
  reconnect();
};

const closeConnection = redis.close.bind(redis);
redis.close = () => {
  closing = true;
  if (timer) clearTimeout(timer);
  closeConnection();
};

export = redis;
