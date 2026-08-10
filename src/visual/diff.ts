import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import type { VisualDiffResult, VisualMask } from "./types";

type MaskRectangle = Pick<VisualMask, "x" | "y" | "width" | "height">;

export function comparePngBuffers(
  sourceBuffer: Buffer,
  localBuffer: Buffer,
  masks: readonly MaskRectangle[],
): VisualDiffResult {
  const source = PNG.sync.read(sourceBuffer);
  const local = PNG.sync.read(localBuffer);

  if (source.width !== local.width || source.height !== local.height) {
    throw new Error(
      "Visual comparisons require images with identical dimensions.",
    );
  }

  const maskedPixels = paintMasks(
    source.data,
    local.data,
    source.width,
    source.height,
    masks,
  );
  const diff = new PNG({ width: source.width, height: source.height });
  const mismatchPixels = pixelmatch(
    source.data,
    local.data,
    diff.data,
    source.width,
    source.height,
    {
      threshold: 0,
      includeAA: true,
    },
  );

  return {
    passed: mismatchPixels === 0,
    mismatchPixels,
    maskedPixels,
    width: source.width,
    height: source.height,
    diff: PNG.sync.write(diff),
  };
}

function paintMasks(
  source: Buffer,
  local: Buffer,
  imageWidth: number,
  imageHeight: number,
  masks: readonly MaskRectangle[],
) {
  const painted = new Uint8Array(imageWidth * imageHeight);
  let maskedPixels = 0;

  for (const mask of masks) {
    const startX = Math.max(0, Math.floor(mask.x));
    const startY = Math.max(0, Math.floor(mask.y));
    const endX = Math.min(imageWidth, Math.ceil(mask.x + mask.width));
    const endY = Math.min(imageHeight, Math.ceil(mask.y + mask.height));

    for (let y = startY; y < endY; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const pixelIndex = y * imageWidth + x;
        const offset = pixelIndex * 4;
        source.set([0, 0, 0, 0], offset);
        local.set([0, 0, 0, 0], offset);
        if (!painted[pixelIndex]) {
          painted[pixelIndex] = 1;
          maskedPixels += 1;
        }
      }
    }
  }

  return maskedPixels;
}
