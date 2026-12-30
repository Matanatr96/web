import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildCompressionSteps,
  compressPhotoFile,
  computeScaledDimensions,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_DIMENSION,
} from "../image-compress";

describe("computeScaledDimensions", () => {
  it("keeps images within maxDimension unchanged without upscaling", () => {
    expect(computeScaledDimensions(1200, 900, 1800)).toEqual({ width: 1200, height: 900 });
    expect(computeScaledDimensions(1800, 1800, 1800)).toEqual({ width: 1800, height: 1800 });
  });

  it("scales landscape iPhone photos preserving aspect ratio", () => {
    // 48MP iPhone Pro landscape photo (8064x6048, 4:3)
    expect(computeScaledDimensions(8064, 6048, 1800)).toEqual({ width: 1800, height: 1350 });
  });

  it("scales portrait iPhone photos preserving aspect ratio", () => {
    // 12MP iPhone portrait photo (3024x4032, 3:4)
    expect(computeScaledDimensions(3024, 4032, 1800)).toEqual({ width: 1350, height: 1800 });
  });

  it("throws on non-positive dimensions", () => {
    expect(() => computeScaledDimensions(0, 100, 1800)).toThrow();
    expect(() => computeScaledDimensions(100, -5, 1800)).toThrow();
  });
});

describe("buildCompressionSteps", () => {
  it("produces monotonically tighter dimension/quality fallbacks", () => {
    const steps = buildCompressionSteps(DEFAULT_MAX_DIMENSION, 0.85);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps[0]).toEqual({ maxDimension: 1800, quality: 0.85 });
    expect(steps[1].quality).toBeLessThan(steps[0].quality);
    expect(steps[steps.length - 1].maxDimension).toBeLessThan(steps[0].maxDimension);
  });

  it("clamps quality bounds safely", () => {
    expect(buildCompressionSteps(1800, 1.5)[0].quality).toBe(0.95);
    expect(buildCompressionSteps(1800, 0.1)[0].quality).toBe(0.4);
  });
});

describe("compressPhotoFile", () => {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:mock-photo");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("steps down quality when initial attempt exceeds maxBytes and clears canvas memory", async () => {
    class MockImage {
      naturalWidth = 4032;
      naturalHeight = 3024;
      width = 4032;
      height = 3024;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const canvases: Array<{ width: number; height: number; quality?: number }> = [];
    let attempt = 0;

    globalThis.document = {
      createElement: vi.fn(() => {
        const record: { width: number; height: number; quality?: number } = { width: 0, height: 0 };
        canvases.push(record);
        return {
          get width() {
            return record.width;
          },
          set width(v: number) {
            record.width = v;
          },
          get height() {
            return record.height;
          },
          set height(v: number) {
            record.height = v;
          },
          getContext: () => ({
            fillStyle: "",
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toBlob: (cb: (b: Blob | null) => void, _type: string, quality: number) => {
            record.quality = quality;
            attempt += 1;
            // First attempt returns 2 MB (too large for 1.5 MB cap); second returns 400 KB.
            const bytes = attempt === 1 ? new Uint8Array(2_000_000) : new Uint8Array(400_000);
            cb(new Blob([bytes], { type: "image/jpeg" }));
          },
        };
      }),
    } as unknown as Document;

    const input = new File([new Uint8Array(6_000_000)], "IMG_1234.HEIC", { type: "image/heic" });
    const result = await compressPhotoFile(input, { maxBytes: DEFAULT_MAX_BYTES });

    expect(result.name).toBe("IMG_1234.jpg");
    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBe(400_000);
    expect(canvases).toHaveLength(2);
    // Both canvases must be cleared to 0x0 to free iOS Safari GPU memory.
    expect(canvases[0].width).toBe(0);
    expect(canvases[0].height).toBe(0);
    expect(canvases[1].width).toBe(0);
    expect(canvases[1].height).toBe(0);
  });

  it("falls back to original file if browser decode fails and file is already small", async () => {
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    globalThis.Image = FailingImage as unknown as typeof Image;

    const smallFile = new File([new Uint8Array(50_000)], "small.webp", { type: "image/webp" });
    const out = await compressPhotoFile(smallFile);
    expect(out).toBe(smallFile);

    const hugeFile = new File([new Uint8Array(5_000_000)], "huge.heic", { type: "image/heic" });
    await expect(compressPhotoFile(hugeFile)).rejects.toThrow("Could not decode image");
  });
});
