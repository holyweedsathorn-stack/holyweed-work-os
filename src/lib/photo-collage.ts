/**
 * Combine several photos into one "album" image for the LINE report group,
 * so the group gets one tidy grid with each task's name on its photo instead
 * of a long run of separate pictures. Browser only (uses canvas).
 *
 * Up to 12 photos go in one image; more are split into several images
 * marked (1/2), (2/2)…
 */

export type CollagePhoto = { file: Blob; label?: string };

const WIDTH = 1440;
const GAP = 8;
const PAD = 8;
const PER_IMAGE = 12;
const FONT = `-apple-system, "Segoe UI", Roboto, "Noto Sans Thai", "Noto Sans", sans-serif`;

export async function makePhotoCollages(photos: CollagePhoto[], heading: string[] = []): Promise<File[] | null> {
  if (photos.length === 0) return [];
  const pages: CollagePhoto[][] = [];
  for (let i = 0; i < photos.length; i += PER_IMAGE) pages.push(photos.slice(i, i + PER_IMAGE));

  try {
    const out: File[] = [];
    for (const [p, page] of pages.entries()) {
      const pageHeading =
        pages.length > 1 && heading.length > 0 ? [`${heading[0]} (${p + 1}/${pages.length})`, ...heading.slice(1)] : heading;
      const blob = await drawPage(page, pageHeading, p * PER_IMAGE);
      if (!blob) return null;
      out.push(new File([blob], `report-${p + 1}.jpg`, { type: "image/jpeg" }));
    }
    return out;
  } catch {
    return null;
  }
}

async function drawPage(photos: CollagePhoto[], heading: string[], startIndex: number): Promise<Blob | null> {
  const n = photos.length;
  const cols = n === 1 ? 1 : n === 2 || n === 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const tile = Math.floor((WIDTH - PAD * 2 - GAP * (cols - 1)) / cols);
  const tileH = n === 1 ? Math.round(tile * 0.75) : tile;
  const headH = heading.length > 0 ? 40 + heading.length * 46 : 0;
  const height = headH + PAD + rows * tileH + (rows - 1) * GAP + PAD;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, WIDTH, height);

  // Heading: checklist name, then branch · shift · date.
  heading.forEach((line, i) => {
    ctx.fillStyle = i === 0 ? "#111111" : "#555555";
    ctx.font = `${i === 0 ? "700 40px" : "500 30px"} ${FONT}`;
    ctx.textBaseline = "top";
    ctx.fillText(fit(ctx, line, WIDTH - 48), 24, 24 + i * 50);
  });

  for (const [i, photo] of photos.entries()) {
    const x = PAD + (i % cols) * (tile + GAP);
    const y = headH + PAD + Math.floor(i / cols) * (tileH + GAP);
    ctx.fillStyle = "#e5e5e5";
    ctx.fillRect(x, y, tile, tileH);

    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(photo.file);
    } catch {
      bitmap = null;
    }
    if (bitmap) {
      // Cover-crop the photo into the tile.
      const scale = Math.max(tile / bitmap.width, tileH / bitmap.height);
      const sw = tile / scale;
      const sh = tileH / scale;
      ctx.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, x, y, tile, tileH);
      bitmap.close();
    }

    // Number + task name on a dark strip at the bottom of the photo.
    const label = `${startIndex + i + 1}${photo.label ? `. ${photo.label}` : ""}`;
    const fontPx = cols === 3 ? 26 : 32;
    const stripH = fontPx + 24;
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    ctx.fillRect(x, y + tileH - stripH, tile, stripH);
    ctx.fillStyle = "#ffffff";
    ctx.font = `600 ${fontPx}px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillText(fit(ctx, label, tile - 24), x + 12, y + tileH - stripH / 2);
  }

  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
}

/** Shorten text with "…" so it fits in maxWidth. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}
