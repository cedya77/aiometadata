// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
export {};

import { gzip } from 'node:zlib';

const compressionMiddleware: any = require('compression');
const { getSetting }: any = require('../lib/settingsService');
const { POSTER_CACHE_ROUTE }: any = require('../lib/posterCache/config');

const SSE_CONTENT_TYPE = 'text/event-stream';
const THRESHOLD_BYTES = 1024;

function isEnabled(): boolean {
  try {
    return getSetting('RESPONSE_COMPRESSION_ENABLED') !== 'false';
  } catch {
    return true;
  }
}

function mountedPath(req: any): string {
  const baseUrl = typeof req.baseUrl === 'string' ? req.baseUrl : '';
  const path = typeof req.path === 'string' ? req.path : '';
  return `${baseUrl}${path}`;
}

function isEventStream(req: any, res: any): boolean {
  const contentType = res.getHeader('Content-Type');
  if (typeof contentType === 'string') return contentType.startsWith(SSE_CONTENT_TYPE);

  const accept = req.headers?.accept;
  return typeof accept === 'string' && accept.includes(SSE_CONTENT_TYPE);
}

function shouldCompressResponse(req: any, res: any): boolean {
  if (!isEnabled()) return false;

  if (isEventStream(req, res)) return false;

  if (mountedPath(req).startsWith(POSTER_CACHE_ROUTE)) return false;

  return compressionMiddleware.filter(req, res);
}

function addVary(res: any): void {
  const vary = String(res.getHeader('Vary') || '');
  if (!/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(vary)) res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
}

/**
 * One-shot gzip on the thread pool for bodies sent whole with res.end (res.json
 * and res.send do). On these JSON bodies brotli was barely smaller, cost more
 * CPU and native memory, and Bun.gzipSync capped throughput by running on the
 * event loop. A response that writes before it ends, such as a static file, is
 * left to the compression middleware below.
 */
function createResponseCompression(): any {
  const streamed = compressionMiddleware({ filter: shouldCompressResponse });
  return (req: any, res: any, next: any) => streamed(req, res, () => {
    const write = res.write;
    const end = res.end;
    const restore = () => {
      res.write = write;
      res.end = end;
    };

    res.write = function (...args: any[]) {
      restore();
      return write.apply(res, args);
    };

    res.end = function (chunk: any, encoding?: any, callback?: any) {
      restore();
      if (typeof chunk === 'function' || chunk == null || res.headersSent || req.method === 'HEAD') {
        return end.call(res, chunk, encoding, callback);
      }
      if (typeof encoding === 'function') {
        callback = encoding;
        encoding = undefined;
      }
      const body: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8');
      if (body.length < THRESHOLD_BYTES || res.getHeader('Content-Encoding') || !shouldCompressResponse(req, res)) {
        return end.call(res, body, callback);
      }
      addVary(res);
      if (/(?:^|,)\s*no-transform\s*(?:,|$)/.test(String(res.getHeader('Cache-Control') || '')) || req.acceptsEncodings(['gzip', 'identity']) !== 'gzip') {
        return end.call(res, body, callback);
      }
      gzip(body, (error, compressed) => {
        if (error) return end.call(res, body, callback);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', compressed.byteLength);
        end.call(res, compressed, callback);
      });
      return res;
    };

    next();
  });
}

export { createResponseCompression, shouldCompressResponse };
