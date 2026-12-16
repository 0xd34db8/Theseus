import { dbGetAsset, dbPutAsset } from "./db";
import { StoredAssetRecord } from "@/types/syllabus";

export const ASSET_URI_PREFIX = "theseus-asset://";
export const DEFAULT_MAX_IMAGE_WIDTH = 1920;
export const DEFAULT_WEBP_QUALITY = 0.82;

const DATA_IMAGE_URL_REGEX =
  /data:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml);base64,[A-Za-z0-9+/=\s]+/gi;

const ASSET_URI_IN_TEXT_REGEX = /theseus-asset:\/\/([A-Za-z0-9._-]+)/g;

// In-memory ObjectURL cache keyed by `${syllabusId}:${assetId}`
const objectUrlCache = new Map<string, string>();
const inflightResolutions = new Map<string, Promise<string | null>>();

export function isAssetUri(src: string | undefined | null): boolean {
  return typeof src === "string" && src.startsWith(ASSET_URI_PREFIX);
}

export function extractAssetId(src: string | undefined | null): string | null {
  if (!isAssetUri(src)) return null;
  const id = src!.slice(ASSET_URI_PREFIX.length).trim();
  return id || null;
}

export function makeAssetUri(assetId: string): string {
  return `${ASSET_URI_PREFIX}${assetId}`;
}

function cacheKey(syllabusId: string, assetId: string): string {
  return `${syllabusId}:${assetId}`;
}

export function getCachedAssetObjectUrl(
  syllabusId: string,
  src: string | undefined | null,
): string | null {
  const assetId = extractAssetId(src);
  if (!assetId) return null;
  return objectUrlCache.get(cacheKey(syllabusId, assetId)) ?? null;
}

export async function resolveAssetObjectUrl(
  syllabusId: string,
  src: string,
): Promise<string | null> {
  const assetId = extractAssetId(src);
  if (!assetId || !syllabusId) return null;

  const key = cacheKey(syllabusId, assetId);
  const existing = objectUrlCache.get(key);
  if (existing) return existing;

  const inflight = inflightResolutions.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const record = await dbGetAsset(syllabusId, assetId);
      if (!record?.blob) return null;
      const url = URL.createObjectURL(record.blob);
      objectUrlCache.set(key, url);
      return url;
    } catch (err) {
      console.error("Failed to resolve asset from IndexedDB:", err);
      return null;
    } finally {
      inflightResolutions.delete(key);
    }
  })();

  inflightResolutions.set(key, promise);
  return promise;
}

export function revokeSyllabusAssetUrls(syllabusId: string): void {
  const prefix = `${syllabusId}:`;
  for (const [key, url] of objectUrlCache.entries()) {
    if (key.startsWith(prefix)) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
      objectUrlCache.delete(key);
    }
  }
}

export function collectAssetIdsFromText(text: string | undefined | null): string[] {
  if (!text) return [];
  const ids = new Set<string>();
  const regex = new RegExp(ASSET_URI_IN_TEXT_REGEX.source, "g");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) ids.add(match[1]);
  }
  return Array.from(ids);
}

/**
 * Computes a deterministic 24-hex-char content hash for a Blob (SHA-256 with fallback).
 */
export async function computeBlobHash(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
      const bytes = new Uint8Array(hashBuffer);
      let hex = "";
      for (let i = 0; i < 12; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
      }
      return hex;
    } catch {}
  }

  // Deterministic FNV-1a 64-bit-ish fallback when SubtleCrypto is unavailable
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0") +
    bytes.length.toString(16).padStart(8, "0")
  );
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to decode image."));
    };
    img.src = url;
  });
}

/**
 * Compresses an image Blob/File or Canvas into WebP (capped at maxWidth, preserving aspect ratio).
 * Vector SVGs are preserved untouched.
 */
export async function compressImageToWebP(
  input: Blob | HTMLCanvasElement,
  options?: { maxWidth?: number; quality?: number },
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
  const maxWidth = options?.maxWidth ?? DEFAULT_MAX_IMAGE_WIDTH;
  const quality = options?.quality ?? DEFAULT_WEBP_QUALITY;

  // Preserve vector SVGs as-is
  if (input instanceof Blob && input.type === "image/svg+xml") {
    return { blob: input, mimeType: "image/svg+xml", ext: "svg" };
  }

  let sourceCanvas: HTMLCanvasElement;

  if (input instanceof HTMLCanvasElement) {
    if (input.width <= maxWidth) {
      sourceCanvas = input;
    } else {
      const scale = maxWidth / input.width;
      const resized = document.createElement("canvas");
      resized.width = Math.round(input.width * scale);
      resized.height = Math.max(1, Math.round(input.height * scale));
      const ctx = resized.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable.");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(input, 0, 0, resized.width, resized.height);
      sourceCanvas = resized;
    }
  } else {
    const img = await loadImageFromBlob(input);
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) {
      throw new Error("Image has invalid dimensions.");
    }

    const scale = nw > maxWidth ? maxWidth / nw : 1;
    const targetW = Math.max(1, Math.round(nw * scale));
    const targetH = Math.max(1, Math.round(nh * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);
    sourceCanvas = canvas;
  }

  const webpBlob = await canvasToBlob(sourceCanvas, "image/webp", quality);
  if (webpBlob && webpBlob.type === "image/webp") {
    return { blob: webpBlob, mimeType: "image/webp", ext: "webp" };
  }

  // Fallback to JPEG if browser cannot encode WebP
  const jpegBlob = await canvasToBlob(sourceCanvas, "image/jpeg", quality);
  if (jpegBlob) {
    return { blob: jpegBlob, mimeType: "image/jpeg", ext: "jpg" };
  }

  throw new Error("Failed to encode compressed image.");
}

/**
 * Compresses an image, hashes it, stores it in IndexedDB for the syllabus,
 * warms the ObjectURL cache, and returns its `theseus-asset://<assetId>` URI.
 */
export async function ingestImageForSyllabus(
  syllabusId: string,
  input: Blob | HTMLCanvasElement,
): Promise<{ uri: string; record: StoredAssetRecord }> {
  const { blob, mimeType, ext } = await compressImageToWebP(input);
  const hash = await computeBlobHash(blob);
  const assetId = `${hash}.${ext}`;

  const record: StoredAssetRecord = {
    syllabusId,
    assetId,
    blob,
    mimeType,
    size: blob.size,
    createdAt: Date.now(),
  };

  await dbPutAsset(record);

  const key = cacheKey(syllabusId, assetId);
  if (!objectUrlCache.has(key)) {
    objectUrlCache.set(key, URL.createObjectURL(blob));
  }

  return { uri: makeAssetUri(assetId), record };
}

/**
 * Converts a data:image/...;base64,... string into a binary Blob.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid data URL.");
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, "");
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mimeType = mimeMatch ? mimeMatch[1] : "image/png";

  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Finds inline `data:image/...` strings in Markdown, compresses them to WebP,
 * stores them in IndexedDB `assets`, and rewrites them to `theseus-asset://<assetId>`.
 */
export async function extractDataUrlsInMarkdown(
  syllabusId: string,
  markdown: string,
): Promise<{
  markdown: string;
  assets: StoredAssetRecord[];
  failedCount: number;
}> {
  if (!markdown || !markdown.includes("data:image/")) {
    return { markdown, assets: [], failedCount: 0 };
  }

  const regex = new RegExp(DATA_IMAGE_URL_REGEX.source, "gi");
  const matches = Array.from(markdown.matchAll(regex));
  if (matches.length === 0) {
    return { markdown, assets: [], failedCount: 0 };
  }

  const assetsMap = new Map<string, StoredAssetRecord>();
  const replacements = new Map<string, string>();
  let failedCount = 0;

  for (const m of matches) {
    const rawDataUrl = m[0];
    if (replacements.has(rawDataUrl)) continue;
    try {
      const rawBlob = dataUrlToBlob(rawDataUrl);
      const { blob, mimeType, ext } = await compressImageToWebP(rawBlob);
      const hash = await computeBlobHash(blob);
      const assetId = `${hash}.${ext}`;
      assetsMap.set(assetId, {
        syllabusId,
        assetId,
        blob,
        mimeType,
        size: blob.size,
        createdAt: Date.now(),
      });
      replacements.set(rawDataUrl, makeAssetUri(assetId));
    } catch (err) {
      console.warn("Failed to convert inline image data URL:", err);
      failedCount++;
      // Strip broken/unconvertible data URL rather than leaving huge broken Base64
      replacements.set(rawDataUrl, "");
    }
  }

  let updated = markdown;
  for (const [raw, replacement] of replacements.entries()) {
    updated = updated.split(raw).join(replacement);
  }

  return {
    markdown: updated,
    assets: Array.from(assetsMap.values()),
    failedCount,
  };
}

export async function getAssetBlob(
  syllabusId: string,
  src: string,
): Promise<Blob | null> {
  const assetId = extractAssetId(src);
  if (!assetId || !syllabusId) return null;
  try {
    const record = await dbGetAsset(syllabusId, assetId);
    return record?.blob ?? null;
  } catch (err) {
    console.error("Failed to read asset blob from IndexedDB:", err);
    return null;
  }
}

export async function imageSourceToPngBlob(
  src: string,
  syllabusId: string,
  imgElement?: HTMLImageElement | null,
): Promise<Blob> {
  if (
    imgElement &&
    imgElement.complete &&
    imgElement.naturalWidth > 0 &&
    (isAssetUri(src) || src.startsWith("blob:") || src.startsWith("data:"))
  ) {
    const canvas = document.createElement("canvas");
    canvas.width = imgElement.naturalWidth;
    canvas.height = imgElement.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);
      const pngBlob = await canvasToBlob(canvas, "image/png", 1);
      if (pngBlob) return pngBlob;
    }
  }

  let sourceBlob: Blob | null = null;
  if (isAssetUri(src)) {
    sourceBlob = await getAssetBlob(syllabusId, src);
  } else if (src.startsWith("data:")) {
    sourceBlob = dataUrlToBlob(src);
  } else if (src) {
    const response = await fetch(src);
    if (!response.ok) {
      throw new Error(`Failed to fetch image (${response.status})`);
    }
    sourceBlob = await response.blob();
  }

  if (!sourceBlob) {
    throw new Error("Image source unavailable.");
  }

  if (sourceBlob.type === "image/png") {
    return sourceBlob;
  }

  const img = await loadImageFromBlob(sourceBlob);
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) {
    throw new Error("Image has invalid dimensions.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.drawImage(img, 0, 0, nw, nh);
  const pngBlob = await canvasToBlob(canvas, "image/png", 1);
  if (!pngBlob) {
    throw new Error("Failed to encode image as PNG.");
  }
  return pngBlob;
}

export interface CopiedImageMeta {
  pngSize: number;
  src: string;
  width?: number | null;
  textAlign?: string | null;
  alt?: string | null;
  title?: string | null;
  copiedAt: number;
}

let lastCopiedImageMeta: CopiedImageMeta | null = null;
const COPIED_IMAGE_META_TTL_MS = 5 * 60 * 1000;

export function matchCopiedImageMeta(pngSize: number): CopiedImageMeta | null {
  if (!lastCopiedImageMeta) return null;
  if (Date.now() - lastCopiedImageMeta.copiedAt > COPIED_IMAGE_META_TTL_MS) {
    lastCopiedImageMeta = null;
    return null;
  }
  if (lastCopiedImageMeta.pngSize !== pngSize) return null;
  return lastCopiedImageMeta;
}

export async function copyImageToClipboard(options: {
  src: string;
  syllabusId: string;
  imgElement?: HTMLImageElement | null;
  width?: number | null;
  textAlign?: string | null;
  alt?: string | null;
  title?: string | null;
}): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }

  const pngPromise = imageSourceToPngBlob(
    options.src,
    options.syllabusId,
    options.imgElement,
  ).then((pngBlob) => {
    lastCopiedImageMeta = {
      pngSize: pngBlob.size,
      src: options.src,
      width: options.width,
      textAlign: options.textAlign,
      alt: options.alt,
      title: options.title,
      copiedAt: Date.now(),
    };
    return pngBlob;
  });

  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": pngPromise,
      }),
    ]);
    return true;
  } catch {
    try {
      const resolvedBlob = await pngPromise;
      await navigator.clipboard.write([
        new ClipboardItem({
          "image/png": resolvedBlob,
        }),
      ]);
      return true;
    } catch (err) {
      console.error("Failed to copy image to clipboard:", err);
      return false;
    }
  }
}
