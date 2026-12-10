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
 * Formats a media pixel width back into the matching ribbon size preset label (or raw px string).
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

  if (Math.abs(ratio - 0.25) < 0.05) return "12";
  if (Math.abs(ratio - 0.35) < 0.05) return "14";
  if (Math.abs(ratio - 0.5) < 0.05) return "18";
  if (Math.abs(ratio - 0.65) < 0.05) return "20";
  if (Math.abs(ratio - 0.75) < 0.05) return "24";
  if (Math.abs(ratio - 0.9) < 0.05) return "32";
  if (Math.abs(ratio - 1.0) < 0.05) return "48";
  return String(w);
}

/**
 * Converts a ribbon size value (preset number 12..48, "16 (normal)", or custom px > 48)
 * into a pixel width for media nodes plus the normalized display value.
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
  if (num <= 48) {
    if (num <= 12) targetWidth = Math.round(safeMaxW * 0.25);
    else if (num <= 14) targetWidth = Math.round(safeMaxW * 0.35);
    else if (num <= 18) targetWidth = Math.round(safeMaxW * 0.5);
    else if (num <= 20) targetWidth = Math.round(safeMaxW * 0.65);
    else if (num <= 24) targetWidth = Math.round(safeMaxW * 0.75);
    else if (num <= 32) targetWidth = Math.round(safeMaxW * 0.9);
    else targetWidth = Math.round(safeMaxW * 1.0);
    targetWidth = Math.max(minW, Math.min(targetWidth, safeMaxW));
  } else {
    targetWidth = Math.max(minW, Math.min(num, safeMaxW));
  }

  return { width: targetWidth, displayValue: String(num) };
}
