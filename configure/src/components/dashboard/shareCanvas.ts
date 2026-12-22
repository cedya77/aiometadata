// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

// Drawing pieces shared by the share cards the dashboard exports.
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const INK = "#f4f5f7";
export const SOFT = "#c4c8ce";
export const MUTED = "#a3a8b0";
export const QUIET = "#9ca1a9";
export const GROUND = "#0c0d0f";
export const GOLD = "#fbbf24";
export const TILE = "rgba(255,255,255,0.055)";
export const TILE_EDGE = "rgba(255,255,255,0.08)";

export type Ctx = CanvasRenderingContext2D;
export type ArtLoader = (url: string) => Promise<Blob | null>;

export interface TextStyle {
  size: number;
  weight: number;
  color: string;
  track?: number;
  align?: CanvasTextAlign;
  maxWidth?: number;
}

export const font = (size: number, weight: number): string => `${weight} ${size}px ${FONT}`;

export function setTrack(ctx: Ctx, px: number): boolean {
  if (!("letterSpacing" in ctx)) return false;
  (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`;
  return true;
}

export function fitted(ctx: Ctx, text: string, maxWidth: number | undefined): string {
  if (!maxWidth || ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** The width text() would draw the value at, letter spacing and any cut included. */
export function measure(ctx: Ctx, value: string, style: TextStyle): number {
  ctx.save();
  ctx.font = font(style.size, style.weight);
  const track = style.track ?? 0;
  const native = setTrack(ctx, track);
  const shown = fitted(ctx, value, style.maxWidth);
  const width = native || !track ? ctx.measureText(shown).width : [...shown].reduce((sum, char) => sum + ctx.measureText(char).width + track, -track);
  ctx.restore();
  return width;
}

export function text(ctx: Ctx, value: string, x: number, y: number, style: TextStyle): number {
  ctx.save();
  ctx.font = font(style.size, style.weight);
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align ?? "left";
  ctx.textBaseline = "alphabetic";
  const track = style.track ?? 0;
  const native = setTrack(ctx, track);
  const shown = fitted(ctx, value, style.maxWidth);
  if (native || !track) {
    ctx.fillText(shown, x, y);
  } else {
    const width = [...shown].reduce((sum, char) => sum + ctx.measureText(char).width + track, -track);
    let at = ctx.textAlign === "right" ? x - width : ctx.textAlign === "center" ? x - width / 2 : x;
    ctx.textAlign = "left";
    for (const char of shown) {
      ctx.fillText(char, at, y);
      at += ctx.measureText(char).width + track;
    }
  }
  const width = ctx.measureText(shown).width;
  ctx.restore();
  return width;
}

export function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function tile(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = TILE;
  ctx.fill();
  rounded(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.strokeStyle = TILE_EDGE;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function cover(ctx: Ctx, image: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number, fx = 0.5, fy = 0.5): void {
  const scale = Math.max(w / image.width, h / image.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(image, (image.width - sw) * fx, (image.height - sh) * fy, sw, sh, x, y, w, h);
}

export function filtersWork(ctx: Ctx): boolean {
  if (!("filter" in ctx)) return false;
  ctx.filter = "blur(2px)";
  const works = ctx.filter === "blur(2px)";
  ctx.filter = "none";
  return works;
}

export function whitened(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Loads art for a card as decoded images, and frees them once the card is drawn. */
export function artImages(load: ArtLoader): { image: (url: string | null | undefined) => Promise<HTMLImageElement | null>; release: () => void } {
  const urls: string[] = [];
  return {
    image: async (url) => {
      if (!url) return null;
      const blob = await load(url).catch(() => null);
      if (!blob) return null;
      const src = URL.createObjectURL(blob);
      urls.push(src);
      const element = new Image();
      element.src = src;
      return element.decode().then(() => element, () => null);
    },
    release: () => {
      for (const src of urls) URL.revokeObjectURL(src);
    },
  };
}

export function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The card could not be drawn"))), "image/png"));
}

export interface ShareCard {
  file: File;
  url: string;
}

/** A drawn card as a PNG file named from the given words. */
export function shareCardFile(blob: Blob, name: string): ShareCard {
  const safe = name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "share-card";
  return { file: new File([blob], `${safe}.png`, { type: "image/png" }), url: URL.createObjectURL(blob) };
}

export const CARD_SIZE_NOTE = `${CARD_WIDTH} × ${CARD_HEIGHT}, sized for a post.`;
