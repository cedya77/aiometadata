// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { SocksClient, type SocksProxy } from 'socks';
import { Agent, buildConnector } from './undici';

const SOCKS_TIMEOUT_MS = 10_000;

/** An undici dispatcher whose connections are tunnelled through one SOCKS4/5 proxy; HTTPS is upgraded inside the tunnel. */
export function socksDispatcher(proxy: SocksProxy): InstanceType<typeof Agent> {
  const tlsConnect = buildConnector({});
  return new Agent({
    connect: async (options: any, callback: any) => {
      const { protocol, hostname, port } = options;
      let socket;
      try {
        ({ socket } = await SocksClient.createConnection({
          command: 'connect',
          proxy,
          timeout: SOCKS_TIMEOUT_MS,
          destination: { host: hostname, port: port ? Number(port) : protocol === 'http:' ? 80 : 443 },
        }));
      } catch (error) {
        callback(error, null);
        return;
      }
      if (protocol !== 'https:') {
        callback(null, socket.setNoDelay());
        return;
      }
      tlsConnect({ ...options, httpSocket: socket }, callback);
    },
  });
}
