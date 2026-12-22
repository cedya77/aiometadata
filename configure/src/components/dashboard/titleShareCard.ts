// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { JellyfinTitle } from "@/hooks/useDashboardQueries";
import { sizedArt } from "./art";
import { iconOf, knownRatings, textOf } from "./criticRatingSources";
import { artImages, CARD_HEIGHT, CARD_WIDTH, cover, filtersWork, fitted, font, GOLD, GROUND, INK, measure, MUTED, rounded, SOFT, text, tile, toPng, whitened, type ArtLoader, type Ctx } from "./shareCanvas";
import { titleFacts } from "./titleHelpers";

const PAD = 64;
const INNER = CARD_WIDTH - PAD * 2;
const BACKDROP_H = 860;
const POSTER_W = 250;
const POSTER_H = 375;
const LOGO_W = 640;
const LOGO_H = 112;
const CHIP_H = 40;
const SCORE_H = 76;
const SCORES = 3;
const OVERVIEW_LINES = 5;
const OVERVIEW_SIZE = 21;
const OVERVIEW_LEADING = 31.5;
const AVATAR = 44;
const AVATARS = 5;
const NAMED = 3;
const FACT_INK = "#e6e8eb";
const PROVIDER_NOTE = /\s*\[Meta provided by [^\]]*\]\s*$/i;

export interface TitleCardOptions {
  /** The name the card says recommends it, or null for none. */
  owner: string | null;
  /** The viewer's own score out of 10, or null to leave it off. */
  rating: number | null;
  /** The address of the network's logo; its name is written without one. */
  networkLogo: Promise<string | null>;
}

type Picture = HTMLImageElement;

/** An image's width at a given height; vector art without a size of its own is taken as square. */
function widthAt(image: Picture, height: number): number {
  return image.naturalWidth && image.naturalHeight ? image.naturalWidth * (height / image.naturalHeight) : height;
}

function contain(ctx: Ctx, image: Picture, x: number, y: number, maxW: number, maxH: number): void {
  const w = image.naturalWidth || maxH;
  const h = image.naturalHeight || maxH;
  const scale = Math.min(maxW / w, maxH / h);
  ctx.drawImage(image, x, y + (maxH - h * scale) / 2, w * scale, h * scale);
}

function lines(ctx: Ctx, value: string, maxWidth: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  const words = value.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    out.push(line);
    line = words[i];
    if (out.length === max) return [...out.slice(0, -1), fitted(ctx, `${out[max - 1]} ${words.slice(i).join(" ")}`, maxWidth)];
  }
  if (line) out.push(line);
  return out.length > max ? [...out.slice(0, max - 1), fitted(ctx, out.slice(max - 1).join(" "), maxWidth)] : out;
}

function star(ctx: Ctx, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  }
  ctx.closePath();
}

/** Draws a title as a 1080 × 1350 card from the art the details page shows, and hands it back as a PNG. */
export async function drawTitleCard(title: JellyfinTitle, options: TitleCardOptions, load: ArtLoader): Promise<Blob> {
  const scores = knownRatings(title.ratings ?? []).slice(0, SCORES);
  const actors = title.people.filter((person) => person.type === "Actor" && person.name);
  const faces = actors.filter((person) => person.photo).slice(0, AVATARS);
  const network = title.network ?? null;
  // Films and metadata without networks (MyAnimeList, for one) name the studio instead.
  const maker = network ? null : title.studios?.[0] ?? null;
  const seasonCount = title.seasons.filter((season) => season.season > 0).length;
  const facts = [...titleFacts(title, seasonCount), title.certification].filter(Boolean).join("  ·  ");
  const overview = (title.overview ?? "").replace(PROVIDER_NOTE, "").trim();

  const art = artImages(load);
  const [backdrop, logo, poster, icons, photos, networkLogo, instanceLogo] = await Promise.all([
    art.image(sizedArt(title.backdropUrl, 1280) ?? title.backdropUrl),
    art.image(sizedArt(title.logoUrl, 500) ?? title.logoUrl),
    art.image(sizedArt(title.posterUrl, 500) ?? title.posterUrl),
    Promise.all(scores.map((rating) => art.image(iconOf(rating)))),
    Promise.all(faces.map((person) => art.image(sizedArt(person.photo, 120) ?? person.photo))),
    options.networkLogo.then((logo) => art.image(logo)),
    art.image(title.instanceLogo || "/logo.png"),
  ]);

  try {
    const canvas = document.createElement("canvas");
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // Without a backdrop the poster, blurred, sets the colour instead.
    if (backdrop) {
      cover(ctx, backdrop, 0, 0, CARD_WIDTH, BACKDROP_H);
    } else if (poster) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, CARD_WIDTH, BACKDROP_H);
      ctx.clip();
      if (filtersWork(ctx)) {
        ctx.filter = "blur(60px) saturate(1.4)";
        ctx.globalAlpha = 0.55;
      } else {
        ctx.globalAlpha = 0.2;
      }
      cover(ctx, poster, -108, -120, CARD_WIDTH * 1.2, BACKDROP_H * 1.1);
      ctx.restore();
    }
    if (backdrop || poster) {
      const shade = ctx.createLinearGradient(0, 0, 0, BACKDROP_H);
      shade.addColorStop(0, "rgba(12,13,15,0.8)");
      shade.addColorStop(0.1, "rgba(12,13,15,0.45)");
      shade.addColorStop(0.22, "rgba(12,13,15,0)");
      shade.addColorStop(0.4, "rgba(12,13,15,0)");
      shade.addColorStop(0.72, "rgba(12,13,15,0.85)");
      shade.addColorStop(1, GROUND);
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, CARD_WIDTH, BACKDROP_H);
    }

    const chip = (x: number, w: number, edge: string) => {
      rounded(ctx, x, PAD, w, 40, 20);
      ctx.fillStyle = "rgba(12,13,15,0.55)";
      ctx.fill();
      rounded(ctx, x + 0.5, PAD + 0.5, w - 1, 39, 19.5);
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    if (options.owner) {
      const label = `${options.owner} recommends`.toUpperCase();
      const style = { size: 15, weight: 600, color: INK, track: 2.6, maxWidth: 600 };
      chip(PAD, measure(ctx, label, style) + 40, "rgba(255,255,255,0.1)");
      text(ctx, label, PAD + 20, PAD + 25, style);
    }
    if (options.rating !== null) {
      const label = `${options.rating}/10`;
      ctx.font = font(20, 700);
      const chipW = 14 + 22 + 10 + ctx.measureText(label).width + 18;
      const chipX = CARD_WIDTH - PAD - chipW;
      chip(chipX, chipW, "rgba(251,191,36,0.35)");
      star(ctx, chipX + 25, PAD + 20, 10);
      ctx.fillStyle = GOLD;
      ctx.fill();
      text(ctx, label, chipX + 46, PAD + 27, { size: 20, weight: 700, color: GOLD });
    }

    const divider = CARD_HEIGHT - PAD - 36 - 24;
    const posterTop = divider - 40 - POSTER_H;
    const chipsTop = posterTop - 40 - CHIP_H;
    const factsBase = chipsTop - 24;
    const logoTop = factsBase - 26 - 26 - LOGO_H;

    if (logo) contain(ctx, logo, PAD, logoTop, LOGO_W, LOGO_H);
    else text(ctx, title.title, PAD, logoTop + LOGO_H - 16, { size: 64, weight: 800, color: INK, track: -1.5, maxWidth: INNER });
    if (facts) text(ctx, facts, PAD, factsBase, { size: 26, weight: 500, color: FACT_INK, maxWidth: INNER });

    let chipX = PAD;
    for (const genre of title.genres) {
      ctx.font = font(18, 400);
      const chipW = ctx.measureText(genre).width + 36;
      if (chipX + chipW > PAD + INNER) break;
      rounded(ctx, chipX, chipsTop, chipW, CHIP_H, CHIP_H / 2);
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.fill();
      rounded(ctx, chipX + 0.5, chipsTop + 0.5, chipW - 1, CHIP_H - 1, CHIP_H / 2);
      ctx.strokeStyle = "rgba(255,255,255,0.1)";
      ctx.stroke();
      text(ctx, genre, chipX + 18, chipsTop + 26, { size: 18, weight: 400, color: FACT_INK });
      chipX += chipW + 10;
    }

    // With no poster the column takes its place.
    const columnX = poster ? PAD + POSTER_W + 32 : PAD;
    const columnW = CARD_WIDTH - PAD - columnX;
    if (poster) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 48;
      ctx.shadowOffsetY = 24;
      rounded(ctx, PAD, posterTop, POSTER_W, POSTER_H, 18);
      ctx.fillStyle = "#16181c";
      ctx.fill();
      ctx.restore();
      ctx.save();
      rounded(ctx, PAD, posterTop, POSTER_W, POSTER_H, 18);
      ctx.clip();
      cover(ctx, poster, PAD, posterTop, POSTER_W, POSTER_H);
      ctx.restore();
      rounded(ctx, PAD + 0.5, posterTop + 0.5, POSTER_W - 1, POSTER_H - 1, 18);
      ctx.strokeStyle = "rgba(255,255,255,0.1)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    let y = posterTop;
    if (scores.length) {
      const scoreW = (columnW - 14 * (SCORES - 1)) / SCORES;
      scores.forEach((rating, i) => {
        const x = columnX + i * (scoreW + 14);
        tile(ctx, x, y, scoreW, SCORE_H, 22);
        const icon = icons[i];
        const iconW = icon ? Math.min(widthAt(icon, 30), scoreW / 2) : 0;
        if (icon) ctx.drawImage(icon, x + 20, y + (SCORE_H - 30) / 2, iconW, 30);
        const { value } = textOf(rating);
        text(ctx, value, x + 20 + (iconW ? iconW + 12 : 0), y + 50, { size: 34, weight: 800, color: INK, track: -1, maxWidth: scoreW - 40 - (iconW ? iconW + 12 : 0) });
      });
      y += SCORE_H + 22;
    }

    if (overview) {
      ctx.font = font(OVERVIEW_SIZE, 400);
      const shown = lines(ctx, overview, columnW, OVERVIEW_LINES);
      shown.forEach((line, i) => text(ctx, line, columnX, y + OVERVIEW_SIZE + i * OVERVIEW_LEADING, { size: OVERVIEW_SIZE, weight: 400, color: SOFT }));
      y += shown.length * OVERVIEW_LEADING + 22;
    }

    const names = actors.slice(0, NAMED).map((person) => person.name).join(", ");
    if (names && y + AVATAR <= posterTop + POSTER_H) {
      let x = columnX;
      photos.forEach((photo) => {
        if (!photo) return;
        const cx = x + AVATAR / 2;
        const cy = y + AVATAR / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, AVATAR / 2 + 3, 0, Math.PI * 2);
        ctx.fillStyle = GROUND;
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, AVATAR / 2, 0, Math.PI * 2);
        ctx.clip();
        cover(ctx, photo, x, y, AVATAR, AVATAR, 0.5, 0.25);
        ctx.restore();
        x += AVATAR - 10;
      });
      const nameX = x === columnX ? columnX : x + 10 + 16;
      text(ctx, names, nameX, y + 29, { size: 17, weight: 400, color: MUTED, maxWidth: columnX + columnW - nameX });
    }

    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(PAD, divider, INNER, 1);
    const footerTop = divider + 24;
    if (networkLogo) {
      const natural = widthAt(networkLogo, 28);
      const w = Math.min(120, natural);
      const h = 28 * (w / natural);
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.drawImage(whitened(networkLogo), PAD, footerTop + (36 - h) / 2, w, h);
      ctx.restore();
    } else {
      const name = network ?? maker;
      if (name) text(ctx, name, PAD, footerTop + 25, { size: 17, weight: 600, color: SOFT, maxWidth: INNER - 80 });
    }
    if (instanceLogo) {
      ctx.save();
      ctx.globalAlpha = 0.9;
      rounded(ctx, CARD_WIDTH - PAD - 40, footerTop - 2, 40, 40, 10);
      ctx.clip();
      ctx.drawImage(instanceLogo, CARD_WIDTH - PAD - 40, footerTop - 2, 40, 40);
      ctx.restore();
    }

    return await toPng(canvas);
  } finally {
    art.release();
  }
}
