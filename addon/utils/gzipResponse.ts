// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import zlib from 'zlib';

const { shouldCompressResponse }: any = require('./responseCompression');

// The compression middleware's own threshold and no-transform rule.
const MIN_BYTES = 1024;
const NO_TRANSFORM = /(?:^|,)\s*?no-transform\s*?(?:,|$)/i;

/** Whether a body of `bytes` should be gzipped here instead of by the compression middleware. */
function shouldGzip(req: any, res: any, bytes: number): boolean {
  if (bytes < MIN_BYTES || res.getHeader('Content-Encoding')) return false;
  if (!shouldCompressResponse(req, res)) return false;
  const cacheControl = res.getHeader('Cache-Control');
  if (typeof cacheControl === 'string' && NO_TRANSFORM.test(cacheControl)) return false;
  return typeof req.acceptsEncodings === 'function' && req.acceptsEncodings('gzip', 'identity') === 'gzip';
}

/**
 * Gzips `body` onto the response; the middleware sees Content-Encoding and leaves
 * it alone. `done` runs once gzip has read all of `body`, and never if the client
 * goes away first, so the buffer is then left to the garbage collector.
 */
function sendGzip(res: any, body: Uint8Array, done: () => void): void {
  res.vary('Accept-Encoding');
  res.setHeader('Content-Encoding', 'gzip');
  res.removeHeader('Content-Length');

  const gzip = zlib.createGzip();
  gzip.once('finish', done);
  gzip.on('error', () => res.destroy());
  res.on('close', () => {
    if (!res.writableFinished) gzip.destroy();
  });
  gzip.pipe(res);
  gzip.end(body);
}

export { sendGzip, shouldGzip };
