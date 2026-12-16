/**
 * Resize a phone photo to at most 1600px on its long side as a JPEG (~200-400
 * KB instead of 3-5 MB) before upload: faster on mobile data, cheaper to
 * store, and small enough for LINE's image preview (1 MB max). Returns null
 * if the browser can't decode it, in which case the original is sent.
 */
export async function shrinkPhoto(file: File, maxSide = 1600, quality = 0.8): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  } catch {
    return null;
  }
}
