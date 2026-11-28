// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

// Runs inside the built image: the outbound guard, proxies, SOCKS and request
// timeouts, all of which Bun's own undici stub silently drops.
//   docker run --rm -v "$PWD/scripts:/checks:ro" --entrypoint bun <image> /checks/check-outbound.cjs
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const DIST = process.env.AIOM_DIST || '/app/dist/server';
const mode = process.argv[2];
process.env.LOG_LEVEL = 'silent';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

function target() {
  return http.createServer((req, res) => {
    if (req.url === '/slow') return void setTimeout(() => res.end('late'), 3000);
    res.end('private data');
  });
}

function httpProxy(seen) {
  const proxy = http.createServer((req, res) => {
    seen.push(req.url);
    res.end('via proxy');
  });
  proxy.on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`);
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  return proxy;
}

// No-auth SOCKS5 CONNECT for IPv4 and domain targets.
function socks5(seen) {
  return net.createServer((client) => {
    client.once('data', () => {
      client.write(Buffer.from([5, 0]));
      client.once('data', (req) => {
        let host;
        let at;
        if (req[3] === 1) { host = [...req.subarray(4, 8)].join('.'); at = 8; }
        else { const length = req[4]; host = req.subarray(5, 5 + length).toString(); at = 5 + length; }
        const port = req.readUInt16BE(at);
        seen.push(`${host}:${port}`);
        const upstream = net.connect(port, host, () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          client.pipe(upstream).pipe(client);
        });
        upstream.on('error', () => client.destroy());
      });
    });
  });
}

const failures = [];
function check(label, ok, detail) {
  if (!ok) failures.push(label);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
}
const outcome = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));

async function direct() {
  const targetPort = await listen(target());
  const url = `http://127.0.0.1:${targetPort}/`;
  const guard = require(path.join(DIST, 'utils/outboundGuard.js'));
  const undici = require(path.join(DIST, 'utils/undici.js'));
  const { socksDispatcher } = require(path.join(DIST, 'utils/socksDispatcher.js'));

  const guarded = await outcome(guard.addonFetch(url));
  check('outbound guard refuses a private address', guarded.error && (guard.isRefusedDestination(guarded.error) || guard.isRefusedDestination(guarded.error.cause)),
    guarded.error ? '' : `fetched ${guarded.value.status}`);

  const proxySeen = [];
  const agent = new undici.ProxyAgent(`http://127.0.0.1:${await listen(httpProxy(proxySeen))}`);
  const viaFetch = await outcome(undici.fetch(`${url}fetch`, { dispatcher: agent }).then((r) => r.text()));
  const viaRequest = await outcome(undici.request(`${url}request`, { dispatcher: agent }).then((r) => r.body.text()));
  check('ProxyAgent routes fetch and request through the proxy', viaFetch.value === 'via proxy' && viaRequest.value === 'via proxy' && proxySeen.length === 2,
    `proxy saw ${proxySeen.length}`);

  const socksSeen = [];
  const socks = socksDispatcher({ type: 5, host: '127.0.0.1', port: await listen(socks5(socksSeen)) });
  const viaSocks = await outcome(undici.request(url, { dispatcher: socks }).then((r) => r.body.text()));
  check('SOCKS dispatcher tunnels through the SOCKS server', viaSocks.value === 'private data' && socksSeen.length === 1, `server relayed ${socksSeen.length}`);

  const closed = socksDispatcher({ type: 5, host: '127.0.0.1', port: 1 });
  const viaClosed = await outcome(undici.request(url, { dispatcher: closed }));
  check('a closed SOCKS proxy fails instead of connecting directly', !!viaClosed.error);

  const started = Date.now();
  const slow = await outcome(undici.request(`${url}slow`, { headersTimeout: 500 }));
  check('headersTimeout ends a slow response', slow.error?.code === 'UND_ERR_HEADERS_TIMEOUT', `${slow.error?.code || 'answered'} after ${Date.now() - started} ms`);
}

async function proxied() {
  const targetPort = await listen(target());
  const url = `http://127.0.0.1:${targetPort}/`;
  const seen = [];
  const proxyUrl = `http://127.0.0.1:${await listen(httpProxy(seen))}`;
  process.env.HTTPS_PROXY = proxyUrl;
  process.env.HTTP_PROXY = proxyUrl;
  const { httpGet } = require(path.join(DIST, 'utils/httpClient.js'));
  const guard = require(path.join(DIST, 'utils/outboundGuard.js'));

  const viaClient = await outcome(httpGet(`${url}client`));
  check('HTTPS_PROXY routes the shared HTTP client through the proxy', viaClient.value?.data === 'via proxy' && seen.some((u) => u.endsWith('/client')),
    `proxy saw ${seen.length}`);

  const before = seen.length;
  const guarded = await outcome(guard.addonFetch(`${url}guarded`));
  check('outbound guard refuses a private address before the proxy', !!guarded.error && seen.length === before, guarded.error ? '' : 'fetched');
}

if (mode === 'direct' || mode === 'proxied') {
  (mode === 'direct' ? direct() : proxied())
    .then(() => process.exit(failures.length ? 1 : 0), (error) => { console.error(error); process.exit(1); });
} else {
  // Proxy settings are read once at load, so each mode gets a fresh process.
  const { spawnSync } = require('node:child_process');
  let failed = false;
  for (const next of ['direct', 'proxied']) {
    const run = spawnSync(process.execPath, [__filename, next], { stdio: 'inherit', env: { ...process.env, HTTPS_PROXY: '', HTTP_PROXY: '' } });
    if (run.status !== 0) failed = true;
  }
  console.log(failed ? 'outbound checks failed' : 'outbound checks passed');
  process.exit(failed ? 1 : 0);
}
