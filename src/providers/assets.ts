import type { MediaContext } from '../services';
import type { ProviderId } from '../types';
import { blobToBytes, normalizeMime, sniffMime, type Bytes } from './bytes';
import { ProviderError } from './errors';
import { imageSize } from './probe';

export interface LoadedImage {
  name: string;
  bytes: Bytes;
  mime: string;
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const SHRINK_BYTES = 4 * 1024 * 1024;
const SHRINK_EDGE = 3072;
const TARGET_EDGE = 2048;

async function readImage(ctx: MediaContext, name: string): Promise<LoadedImage | 'missing' | 'not-image'> {
  let blob: Blob | undefined;
  try {
    blob = await ctx.getAsset(name);
  } catch {
    blob = undefined;
  }
  if (!blob) return 'missing';
  const bytes = await blobToBytes(blob);
  const mime = sniffMime(bytes) ?? normalizeMime(blob.type) ?? '';
  if (!IMAGE_TYPES.has(mime)) return 'not-image';
  return shrinkImage({ name, bytes, mime });
}

/**
 * Reference images for conditioning. Missing or non-image assets are skipped with a warning
 * (returned to the caller in MediaOutput.meta.warnings) rather than failing the whole request.
 */
export async function loadReferences(
  ctx: MediaContext,
  names: readonly string[] | undefined,
  max: number,
  warnings: string[],
): Promise<LoadedImage[]> {
  const unique = [...new Set((names ?? []).map((n) => n.trim()).filter(Boolean))];
  if (unique.length > max) warnings.push(`Only the first ${max} reference images were used.`);
  const out: LoadedImage[] = [];
  for (const name of unique.slice(0, max)) {
    const result = await readImage(ctx, name);
    if (result === 'missing') warnings.push(`Reference "${name}" isn't in this project, so it was skipped.`);
    else if (result === 'not-image') warnings.push(`Reference "${name}" isn't a PNG, JPEG, WebP or GIF image, so it was skipped.`);
    else out.push(result);
  }
  return out;
}

/** The still to animate (image-to-video). Unlike references, a missing start image is an error. */
export async function loadStartImage(ctx: MediaContext, name: string, provider: ProviderId): Promise<LoadedImage> {
  const result = await readImage(ctx, name.trim());
  if (result === 'missing') {
    throw new ProviderError('invalid', `The start image "${name}" isn't in this project. Generate or upload it first.`, { provider });
  }
  if (result === 'not-image') {
    throw new ProviderError('invalid', `The start image "${name}" must be a PNG, JPEG or WebP image.`, { provider });
  }
  return result;
}

/**
 * Re-encodes very large images (phone photos) to ~2K before upload: providers cap inline payloads
 * and bigger inputs don't improve results. Browser-only; elsewhere the original is kept.
 */
export async function shrinkImage(image: LoadedImage): Promise<LoadedImage> {
  const size = imageSize(image.bytes);
  const tooBig = image.bytes.length > SHRINK_BYTES || (size !== null && Math.max(size.width, size.height) > SHRINK_EDGE);
  if (!tooBig) return image;
  // PNG/WebP may carry transparency; keep it. Photos go to JPEG.
  return (await reencode(image, image.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png', TARGET_EDGE)) ?? image;
}

/** The image (a GIF's first frame, say) as a PNG, for providers that don't take its format. Browser-only. */
export async function toPng(image: LoadedImage): Promise<LoadedImage | undefined> {
  return image.mime === 'image/png' ? image : reencode(image, 'image/png');
}

/** Draws the image on a canvas (scaled to fit maxEdge) and encodes it; undefined where that isn't possible. */
async function reencode(image: LoadedImage, type: 'image/png' | 'image/jpeg', maxEdge = Infinity): Promise<LoadedImage | undefined> {
  if (typeof createImageBitmap !== 'function') return undefined;
  try {
    const bitmap = await createImageBitmap(new Blob([image.bytes], { type: image.mime }));
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    let blob: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
      blob = await canvas.convertToBlob({ type, quality: 0.92 });
    } else if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    }
    bitmap.close();
    if (!blob || blob.size === 0) return undefined;
    return { name: image.name, bytes: await blobToBytes(blob), mime: type };
  } catch {
    return undefined;
  }
}
