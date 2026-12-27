// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Parser } from 'htmlparser2';

/**
 * XML as plain objects: attributes under `$`, text under `_`, every child element in an array by its name, and an
 * element with only text as a string. Throws on a stray `<` and on an element never closed, as in a file cut short.
 */
export function parseXml(xml: string): Record<string, any> | null {
  const open: Array<{ value: any; start: number; cdata: boolean }> = [];
  const source = xml.replace(/^\uFEFF/, '');
  let result: Record<string, any> | null = null;
  let inCdata = false;

  const parser: Parser = new Parser({
    onopentag(_name, attributes) {
      const value: any = { _: '' };
      if (Object.keys(attributes).length) value.$ = { ...attributes };
      open.push({ value, start: parser.startIndex, cdata: false });
    },
    ontext(text) {
      if (!result && !inCdata && source[parser.startIndex] === '<') throw new Error('Unexpected <');
      const element = open.at(-1);
      if (!element) return;
      element.value._ += text;
      if (inCdata && text) element.cdata = true;
    },
    oncdatastart() { inCdata = true; },
    oncdataend() { inCdata = false; },
    onclosetag(name, implied) {
      const element = open.pop()!;
      // A self-closing tag is reported as implied too, but at the position it opened.
      if (!result && implied && parser.startIndex !== element.start) throw new Error(`Unclosed tag: ${name}`);
      let value = element.value;
      const text = value._;
      if (!element.cdata && !text.trim()) delete value._;
      const keys = Object.keys(value);
      if (!keys.length || (keys.length === 1 && keys[0] === '_')) value = text;
      const parent = open.at(-1)?.value;
      if (parent) (parent[name] ??= []).push(value);
      else result ??= { [name]: value };
    },
  }, { xmlMode: true });

  parser.end(source);
  return result;
}
