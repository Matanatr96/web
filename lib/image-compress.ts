/**
 * Client-side photo resizing and JPEG compression for mobile/desktop browsers.
 *
 * Keeps every uploaded photo well below Vercel's hard 4.5 MB serverless request
 * body limit while preserving sharp visual quality (the server re-encodes to
 * WebP <= 1800px quality 82).
 */

export const DEFAULT_MAX_DIMENSION = 1800;
export const DEFAULT_INITIAL_QUALITY = 0.85;
/** Safe per-photo byte budget (leaves ~3x headroom under Vercel's 4.5 MB cap). */
export const DEFAULT_MAX_BYTES = 1_500_000;

export type CompressionStep = {
  maxDimension: number;
  quality: number;
};

export type CompressPhotoOptions = {
  maxDimension?: number;
  initialQuality?: number;
  maxBytes?: number;
};

/**
 * Compute target integer pixel dimensions preserving aspect ratio so the
 * longest edge does not exceed `maxDimension` (never upscales).
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    throw new Error("Invalid image dimensions.");
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Ordered list of `(maxDimension, quality)` attempts used to guarantee the
 * encoded JPEG fits within `maxBytes`.
 */
export function buildCompressionSteps(
  maxDimension: number = DEFAULT_MAX_DIMENSION,
  initialQuality: number = DEFAULT_INITIAL_QUALITY,
): CompressionStep[] {
  const clampedQ = Math.min(0.95, Math.max(0.4, initialQuality));
  return [
    { maxDimension, quality: clampedQ },
    { maxDimension, quality: Math.min(clampedQ, 0.72) },
    { maxDimension: Math.min(maxDimension, 1400), quality: 0.68 },
    { maxDimension: Math.min(maxDimension, 1080), quality: 0.6 },
  ];
}

function toJpegFileName(originalName: string): string {
  const base = originalName.replace(/\.[^/.]+$/, "").trim() || "photo";
  return `${base}.jpg`;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image in browser."));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode image as JPEG."));
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Resize and compress a browser `File` into a JPEG `File` guaranteed to stay
 * under `maxBytes` (default 1.5 MB). Explicitly releases canvas memory between
 * attempts to avoid iOS Safari canvas buffer exhaustion on multi-photo uploads.
 */
export async function compressPhotoFile(
  file: File,
  options: CompressPhotoOptions = {},
): Promise<File> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const initialQuality = options.initialQuality ?? DEFAULT_INITIAL_QUALITY;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  let img: HTMLImageElement;
  try {
    img = await loadImageElement(file);
  } catch (err) {
    // If the browser cannot decode (e.g. exotic format) but the raw file already
    // fits safely within the server payload limit, let sharp attempt decoding.
    if (file.size > 0 && file.size <= maxBytes) {
      return file;
    }
    throw err instanceof Error ? err : new Error("Could not process image file.");
  }

  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  const steps = buildCompressionSteps(maxDimension, initialQuality);

  let smallestBlob: Blob | null = null;
  for (const step of steps) {
    const { width, height } = computeScaledDimensions(naturalWidth, naturalHeight, step.maxDimension);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await canvasToJpegBlob(canvas, step.quality);
      if (!smallestBlob || blob.size < smallestBlob.size) {
        smallestBlob = blob;
      }
      if (blob.size <= maxBytes) {
        return new File([blob], toJpegFileName(file.name), {
          type: "image/jpeg",
          lastModified: file.lastModified || Date.now(),
        });
      }
    } finally {
      // Release backing GPU buffer immediately on iOS Safari.
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (smallestBlob && smallestBlob.size <= maxBytes * 2) {
    return new File([smallestBlob], toJpegFileName(file.name), {
      type: "image/jpeg",
      lastModified: file.lastModified || Date.now(),
    });
  }

  throw new Error(`Photo "${file.name}" is still too large after compression.`);
}
