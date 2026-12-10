export const FONT_SIZE_OPTIONS = [
  { value: "12", label: "12" },
  { value: "14", label: "14" },
  { value: "16", label: "16 (normal)" },
  { value: "18", label: "18" },
  { value: "20", label: "20" },
  { value: "24", label: "24" },
  { value: "32", label: "32" },
  { value: "48", label: "48" },
] as const;

export const DEFAULT_PASTED_IMAGE_SIZE = "18";
export const DEFAULT_PASTED_IMAGE_ALIGN = "center" as const;

/**
 * Strictly increasing anchor points mapping ribbon size scale values (8..48)
 * to editor width ratios (0.10..1.00), allowing exact preset matches and smooth
 * intermediate values without falling back to raw pixel numbers.
 */
const MEDIA_SIZE_ANCHORS: ReadonlyArray<{ size: number; ratio: number }> = [
  { size: 8, ratio: 0.1 },
  { size: 12, ratio: 0.25 },
  { size: 14, ratio: 0.35 },
  { size: 16, ratio: 0.425 },
  { size: 18, ratio: 0.5 },
  { size: 20, ratio: 0.65 },
  { size: 24, ratio: 0.75 },
  { size: 32, ratio: 0.9 },
  { size: 48, ratio: 1.0 },
];

function sizeToRatio(size: number): number {
  const first = MEDIA_SIZE_ANCHORS[0];
  const last = MEDIA_SIZE_ANCHORS[MEDIA_SIZE_ANCHORS.length - 1];
  if (size <= first.size) return first.ratio;
  if (size >= last.size) return last.ratio;

  for (let i = 0; i < MEDIA_SIZE_ANCHORS.length - 1; i++) {
    const a = MEDIA_SIZE_ANCHORS[i];
    const b = MEDIA_SIZE_ANCHORS[i + 1];
    if (size >= a.size && size <= b.size) {
      const t = (size - a.size) / (b.size - a.size);
      return a.ratio + t * (b.ratio - a.ratio);
    }
  }
  return last.ratio;
}

function ratioToSize(ratio: number): number {
  const first = MEDIA_SIZE_ANCHORS[0];
  const last = MEDIA_SIZE_ANCHORS[MEDIA_SIZE_ANCHORS.length - 1];
  if (ratio <= first.ratio) return first.size;
  if (ratio >= last.ratio) return last.size;

  for (let i = 0; i < MEDIA_SIZE_ANCHORS.length - 1; i++) {
    const a = MEDIA_SIZE_ANCHORS[i];
    const b = MEDIA_SIZE_ANCHORS[i + 1];
    if (ratio >= a.ratio && ratio <= b.ratio) {
      const t = (ratio - a.ratio) / (b.ratio - a.ratio);
      return Math.round(a.size + t * (b.size - a.size));
    }
  }
  return last.size;
}

/**
 * Formats a media pixel width back into the continuous ribbon size scale
 * (exact presets or interpolated intermediate values like 19, 22, 28).
 */
export function formatMediaSizeLabel(
  width: number | string | null | undefined,
  maxW: number,
): string {
  if (width === null || width === undefined || width === "") {
    return "16 (normal)";
  }
  const w = typeof width === "number" ? width : parseInt(String(width), 10);
  if (isNaN(w) || w <= 0) return "16 (normal)";

  const safeMaxW = maxW > 0 ? maxW : 700;
  const ratio = w / safeMaxW;
  return String(ratioToSize(ratio));
}

/**
 * Converts a ribbon size value (preset or intermediate number 8..48, "16 (normal)",
 * or custom px > 48) into a pixel width for media nodes plus the normalized display value.
 */
export function resolveMediaWidthFromSize(
  rawVal: string | number,
  maxW: number,
  minW: number,
): { width: number | null; displayValue: string } {
  const clean = String(rawVal).replace(/\(normal\)/gi, "").trim();
  const num = parseInt(clean, 10);
  const safeMaxW = Math.max(minW, maxW > 0 ? maxW : 700);

  if (
    isNaN(num) ||
    clean.toLowerCase() === "normal" ||
    clean.toLowerCase() === "auto" ||
    num === 16
  ) {
    return { width: null, displayValue: "16 (normal)" };
  }

  let targetWidth: number;
  let displayValue: string;
  if (num <= 48) {
    const clampedSize = Math.max(8, num);
    targetWidth = Math.max(
      minW,
      Math.min(Math.round(safeMaxW * sizeToRatio(clampedSize)), safeMaxW),
    );
    displayValue = String(clampedSize);
  } else {
    targetWidth = Math.max(minW, Math.min(num, safeMaxW));
    displayValue = String(ratioToSize(targetWidth / safeMaxW));
  }

  return { width: targetWidth, displayValue };
}
