// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
/**
 * Sends a JSON body the way res.json would (same headers, ETag and 304), encoded
 * once into a pooled buffer that the ETag, the write and gzip all read, instead of
 * a new Buffer per response. Anything outside the common case (app JSON settings,
 * an app's own ETag function, other content types, a response that isn't
 * Express's) goes through Express exactly as before.
 */
import { createHash } from 'crypto';
import { returnBodyBuffer, takeBodyBuffer } from './bodyBuffers';
import { sendGzip, shouldGzip } from './gzipResponse';

type Replacer = (this: any, key: string, value: any) => any;

const JSON_TYPE = 'application/json; charset=utf-8';
// What res.json and res.send leave as the type, given one of these beforehand.
const JSON_TYPE_PRESET = /^application\/json(?:\s*;\s*charset="?utf-8"?)?$/i;

// The `etag` package's algorithm: the length in bytes and a SHA-1 of the UTF-8
// bytes, so the value matches what Express would have sent.
function etagOf(body: Uint8Array, bytes: number, weak: boolean): string {
  if (bytes === 0) return weak ? 'W/"0-2jmj7l5rSw0yVb/vlWAYkK/YBwk"' : '"0-2jmj7l5rSw0yVb/vlWAYkK/YBwk"';
  const hash = createHash('sha1').update(body).digest('base64').substring(0, 27);
  const tag = `"${bytes.toString(16)}-${hash}"`;
  return weak ? `W/${tag}` : tag;
}

// Express keeps the ETag function it uses in the 'etag fn' setting. This tells
// its own weak or strong one apart from an app's own by trying it on a sample,
// once per function: 'weak' or 'strong', null for no ETags, undefined for an
// app's own function, which is left to Express.
const ETAG_SAMPLE = 'aiometadata \u00e9tag sample';
type EtagFn = (body: Buffer, encoding: undefined) => unknown;
const etagKinds = new WeakMap<EtagFn, 'weak' | 'strong' | undefined>();

function etagMode(app: any): 'weak' | 'strong' | null | undefined {
  const fn: EtagFn | undefined = app.get('etag fn');
  if (typeof fn !== 'function') return null;
  if (etagKinds.has(fn)) return etagKinds.get(fn);
  let kind: 'weak' | 'strong' | undefined;
  try {
    const sample = Buffer.from(ETAG_SAMPLE, 'utf8');
    const tag = fn(sample, undefined);
    if (tag === etagOf(sample, sample.length, true)) kind = 'weak';
    else if (tag === etagOf(sample, sample.length, false)) kind = 'strong';
  } catch {
    kind = undefined;
  }
  etagKinds.set(fn, kind);
  return kind;
}

// Returns false, having sent nothing, when Express should send this one itself.
function trySendText(req: any, res: any, text: string): boolean {
  const app = req.app;
  if (!app || typeof res.get !== 'function' || typeof res.getHeaders !== 'function') return false;
  if (app.get('json escape') || app.get('json spaces') !== undefined || app.get('json replacer') !== undefined) return false;
  const mode = etagMode(app);
  if (mode === undefined) return false;
  const type = res.get('Content-Type');
  if (type && !JSON_TYPE_PRESET.test(String(type))) return false;

  res.setHeader('Content-Type', JSON_TYPE);
  const bytes = Buffer.byteLength(text, 'utf8');
  const buffer = takeBodyBuffer(bytes);
  buffer.write(text, 0, bytes, 'utf8');
  const body = buffer.subarray(0, bytes);
  const release = () => returnBodyBuffer(buffer);
  if (!res.get('Transfer-Encoding')) res.setHeader('Content-Length', bytes);
  if (mode && !res.get('ETag')) res.setHeader('ETag', etagOf(body, bytes, mode === 'weak'));

  if (req.fresh) res.status(304);

  if (res.statusCode === 204 || res.statusCode === 304) {
    res.removeHeader('Content-Type');
    res.removeHeader('Content-Length');
    res.removeHeader('Transfer-Encoding');
    release();
    res.end();
  } else if (res.statusCode === 205) {
    res.setHeader('Content-Length', '0');
    res.removeHeader('Transfer-Encoding');
    release();
    res.end();
  } else if (req.method === 'HEAD') {
    release();
    res.end();
  } else if (shouldGzip(req, res, bytes)) {
    sendGzip(res, body, release);
  } else {
    // 'finish' means every byte has gone to the socket, through any compression
    // the middleware chose; a client that goes away never finishes, and the
    // buffer is then left to the garbage collector.
    res.once('finish', release);
    res.end(body);
  }
  return true;
}

/**
 * res.json(body) without a new Buffer per response. With `replacer`, it stands in for
 * res.send(JSON.stringify(body, replacer)) instead.
 */
function sendJson(req: any, res: any, body: unknown, replacer?: Replacer): any {
  const text = JSON.stringify(body, replacer);
  if (typeof text === 'string' && trySendText(req, res, text)) return res;
  return replacer ? res.send(text) : res.json(body);
}

export { sendJson, etagOf };
