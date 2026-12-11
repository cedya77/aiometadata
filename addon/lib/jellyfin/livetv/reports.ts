// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { isLiveJellyfinId, normaliseJellyfinId, unpackProgramId } from '../idsCodec';

export function reportItemId(req: any): string | undefined {
  const raw = req?.body?.ItemId ?? req?.body?.itemId ?? req?.params?.itemId;
  return raw ? String(raw) : undefined;
}

/** Answers a client's report or mark on a channel or programme, which no history keeps; a report on a channel is handed to `onChannel` after the answer. */
export function liveReportGuard(kind: 'report' | 'state', emptyUserData: Record<string, unknown>, onChannel?: (req: any) => void) {
  return (req: any, res: any, next: any): void => {
    const raw = reportItemId(req);
    if (!isLiveJellyfinId(raw)) {
      next();
      return;
    }
    if (kind === 'report') {
      res.status(204).end();
      if (onChannel && !unpackProgramId(raw!)) onChannel(req);
      return;
    }
    const id = normaliseJellyfinId(raw!);
    res.status(200).json({ ...emptyUserData, Key: id, ItemId: id });
  };
}
