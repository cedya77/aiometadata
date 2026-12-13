// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Dispatcher } from 'undici';
import { socksDispatcher } from 'fetch-socks';
import { envInt } from './envNumber';

/**
 * Hands every request to the newest agent and starts a new one once the current one is `maxAgeMs` old. The old agent
 * finishes what it is carrying and then closes, so no connection outlives its age by more than one request.
 */
class AgingDispatcher extends Dispatcher {
  private current: Dispatcher;
  private bornAt = Date.now();

  constructor(private readonly make: () => Dispatcher, private readonly maxAgeMs: number) {
    super();
    this.current = make();
  }

  private live(): Dispatcher {
    if (Date.now() - this.bornAt >= this.maxAgeMs) {
      const old = this.current;
      this.current = this.make();
      this.bornAt = Date.now();
      old.close().catch(() => {});
    }
    return this.current;
  }

  dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    return this.live().dispatch(options, handler);
  }

  close(): Promise<void>;
  close(callback: () => void): void;
  close(callback?: () => void): any {
    const done = this.current.close();
    if (!callback) return done;
    done.then(() => callback(), () => callback());
  }

  destroy(): Promise<void>;
  destroy(error: Error | null): Promise<void>;
  destroy(callback: () => void): void;
  destroy(error: Error | null, callback: () => void): void;
  destroy(first?: Error | null | (() => void), second?: () => void): any {
    const callback = typeof first === 'function' ? first : second;
    const done = this.current.destroy(typeof first === 'function' ? null : first ?? null);
    if (!callback) return done;
    done.then(() => callback(), () => callback());
  }
}

/** A dispatcher through a socks4:// or socks5:// proxy URL; throws on any other protocol. */
export function socksProxyDispatcher(proxyUrl: URL): Dispatcher {
  if (proxyUrl.protocol !== 'socks5:' && proxyUrl.protocol !== 'socks4:') throw new Error(`Unsupported proxy protocol: ${proxyUrl.protocol}`);
  const proxy = {
    type: proxyUrl.protocol === 'socks5:' ? 5 : 4,
    host: proxyUrl.hostname,
    port: parseInt(proxyUrl.port),
    userId: proxyUrl.username,
    password: proxyUrl.password,
  } as const;
  const connectTimeout = envInt('SOCKS_PROXY_CONNECT_TIMEOUT_MS', 10_000, 1000);
  const make = () => socksDispatcher(proxy, { connect: { timeout: connectTimeout, allowH2: false } });
  const maxAgeMs = envInt('SOCKS_PROXY_MAX_CONNECTION_AGE_MS', 0, 0);
  return maxAgeMs > 0 ? new AgingDispatcher(make, maxAgeMs) : make();
}
