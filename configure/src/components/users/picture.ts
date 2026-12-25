// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
const LINK = /^https?:\/\/\S/i;
const UPLOAD = /^(data:image\/|\/api\/avatars\/)/i;
const SIZE = 256;

export const isUploadedPicture = (value?: string): boolean => Boolean(value && UPLOAD.test(value));

export const isPictureLink = (value?: string): boolean => Boolean(value && LINK.test(value));

export const isPicture = (value?: string): boolean => isPictureLink(value) || isUploadedPicture(value);

export async function pictureFromFile(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw images');
  const side = Math.min(image.width, image.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  image.close();
  const webp = canvas.toDataURL('image/webp', 0.85);
  if (webp.startsWith('data:image/webp')) return webp;
  // Safari writes no WebP, and JPEG has no transparency.
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SIZE, SIZE);
  return canvas.toDataURL('image/jpeg', 0.85);
}
