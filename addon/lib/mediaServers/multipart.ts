// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import busboy from 'busboy';

const MAX_FIELD_BYTES = 2 * 1024 * 1024;

/**
 * The JSON a multipart upload carries in one of its text fields: Plex names it payload, Emby data.
 * Files such as Plex's thumbnail are read past and dropped.
 */
export function readMultipartJson(req: any): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let parser: busboy.Busboy;
    try {
      parser = busboy({ headers: req.headers, limits: { fields: 8, fieldSize: MAX_FIELD_BYTES, files: 4, fileSize: 4 * 1024 * 1024 } });
    } catch (error) {
      reject(error);
      return;
    }
    let found: unknown = null;
    parser.on('field', (_name, value, info) => {
      if (found !== null || info.valueTruncated) return;
      const trimmed = value.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        found = JSON.parse(trimmed);
      } catch {
        // not this field
      }
    });
    parser.on('file', (_name, stream) => stream.resume());
    parser.on('error', reject);
    parser.on('close', () => resolve(found));
    req.pipe(parser);
  });
}
