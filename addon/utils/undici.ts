// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type * as Undici from 'undici';

// Bun answers a bare `undici` with its own stub, whose Agent ignores `connect`
// and whose request() ignores dispatchers and timeouts: proxies, SOCKS and the
// outbound guard would all be bypassed. The subpath loads the real package.
const undici: typeof Undici = require('undici/index.js');

export const { Agent, ProxyAgent, buildConnector, fetch, FormData, request, setGlobalDispatcher } = undici;
export type Agent = Undici.Agent;
export type ProxyAgent = Undici.ProxyAgent;
export type Dispatcher = Undici.Dispatcher;
export default undici;
