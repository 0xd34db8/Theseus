import { zip, unzip, strToU8, strFromU8, type AsyncZippable } from "fflate";
import {
  AnchoredComment,
  NoteComment,
  StoredAssetRecord,
  StoredNoteRecord,
  SyllabusData,
  SyllabusItem,
  TopicNote,
} from "@/types/syllabus";
import { ASSET_URI_PREFIX, collectAssetIdsFromText } from "./assets";
import {
  getAllAssetsForSyllabus,
  getAllNotesForSyllabus,
  stripNotesFromItems,
} from "./storage";

export const THESEUS_ARCHIVE_FORMAT = "theseus";
export const THESEUS_ARCHIVE_VERSION = 2;

export interface TheseusArchiveManifest {
  format: typeof THESEUS_ARCHIVE_FORMAT;
  version: number;
  id: string;
  fileName: string;
  lastModified: string;
}

interface ArchiveNoteMeta {
  id: string;
  title: string;
  updatedAt: string;
  file: string;
  commentsFile?: string;
  anchoredCommentsFile?: string;
}

export interface ImportedTheseusArchive {
  syllabus: SyllabusData;
  notes: StoredNoteRecord[];
  assets: StoredAssetRecord[];
}

function zipAsync(files: AsyncZippable): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    zip(files, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

function unzipAsync(data: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    unzip(data, (err, files) => {
      if (err) reject(err);
      else resolve(files);
    });
  });
}

function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function rewriteAppUrisToArchivePaths(text: string): string {
  if (!text || !text.includes(ASSET_URI_PREFIX)) return text;
  return text.replace(/theseus-asset:\/\/([A-Za-z0-9._-]+)/g, "assets/$1");
}

function rewriteArchivePathsToAppUris(
  text: string,
  knownAssetIds: Set<string>,
): string {
  if (!text || !text.includes("assets/")) return text;
  return text.replace(/assets\/([A-Za-z0-9._-]+)/g, (full, assetId: string) => {
    if (knownAssetIds.has(assetId)) {
      return `${ASSET_URI_PREFIX}${assetId}`;
    }
    return full;
  });
}

function inferMimeTypeFromAssetId(assetId: string): string {
  const lower = assetId.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "application/octet-stream";
}

function collectActiveTopicIds(items: SyllabusItem[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: SyllabusItem[]) => {
    for (const item of list) {
      if (item.hasNote) {
        ids.add(item.id);
      }
      if (item.children && item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(items);
  return ids;
}

function makeSafeNoteBaseName(topicId: string, usedNames: Set<string>): string {
  const base = topicId.replace(/[^a-zA-Z0-9._-]/g, "_") || "topic";
  let candidate = base;
  let counter = 1;
  while (usedNames.has(candidate)) {
    candidate = `${base}_${counter++}`;
  }
  usedNames.add(candidate);
  return candidate;
}

/**
 * Packs a syllabus tree, its active topic notes (as Markdown + optional comments JSON),
 * and referenced binary image assets into a single ZIP `.theseus` Blob.
 */
export async function buildTheseusArchiveBlob(
  syllabus: SyllabusData,
  notesOverride?: StoredNoteRecord[],
  assetsOverride?: StoredAssetRecord[],
): Promise<Blob> {
  const strippedItems = stripNotesFromItems(syllabus.items || []);
  const activeNoteTopicIds = collectActiveTopicIds(strippedItems);

  const [allNotes, allAssets] = await Promise.all([
    notesOverride ? Promise.resolve(notesOverride) : getAllNotesForSyllabus(syllabus.id),
    assetsOverride ? Promise.resolve(assetsOverride) : getAllAssetsForSyllabus(syllabus.id),
  ]);

  const manifest: TheseusArchiveManifest = {
    format: THESEUS_ARCHIVE_FORMAT,
    version: THESEUS_ARCHIVE_VERSION,
    id: syllabus.id,
    fileName: syllabus.fileName || "Untitled Syllabus",
    lastModified: syllabus.lastModified || "Just now",
  };

  const files: AsyncZippable = {
    "manifest.json": [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
    "tree.json": [strToU8(JSON.stringify(strippedItems, null, 2)), { level: 6 }],
  };

  const notesIndex: Record<string, ArchiveNoteMeta> = {};
  const usedNoteNames = new Set<string>();
  const referencedAssetIds = new Set<string>();

  for (const rec of allNotes) {
    if (!activeNoteTopicIds.has(rec.topicId)) continue;
    const { note } = rec;
    const safeName = makeSafeNoteBaseName(rec.topicId, usedNoteNames);
    const mdRelPath = `notes/${safeName}.md`;

    for (const id of collectAssetIdsFromText(note.content)) {
      referencedAssetIds.add(id);
    }

    const exportedMarkdown = rewriteAppUrisToArchivePaths(note.content || "");
    files[mdRelPath] = [strToU8(exportedMarkdown), { level: 6 }];

    const meta: ArchiveNoteMeta = {
      id: note.id || `note-${rec.topicId}`,
      title: note.title || "",
      updatedAt: note.updatedAt || "",
      file: `${safeName}.md`,
    };

    if (Array.isArray(note.subComments) && note.subComments.length > 0) {
      const exportedComments: NoteComment[] = note.subComments.map((c) => {
        for (const id of collectAssetIdsFromText(c.content)) {
          referencedAssetIds.add(id);
        }
        return {
          ...c,
          content: rewriteAppUrisToArchivePaths(c.content || ""),
        };
      });
      const commentsFile = `${safeName}.comments.json`;
      files[`notes/${commentsFile}`] = [
        strToU8(JSON.stringify(exportedComments, null, 2)),
        { level: 6 },
      ];
      meta.commentsFile = commentsFile;
    }

    if (
      Array.isArray(note.anchoredComments) &&
      note.anchoredComments.length > 0
    ) {
      const exportedAnchoredComments: AnchoredComment[] =
        note.anchoredComments.map((c) => {
          if (c.anchorSrc) {
            for (const id of collectAssetIdsFromText(c.anchorSrc)) {
              referencedAssetIds.add(id);
            }
          }
          return {
            ...c,
            ...(c.anchorSrc
              ? { anchorSrc: rewriteAppUrisToArchivePaths(c.anchorSrc) }
              : {}),
          };
        });
      const anchoredCommentsFile = `${safeName}.anchored-comments.json`;
      files[`notes/${anchoredCommentsFile}`] = [
        strToU8(JSON.stringify(exportedAnchoredComments, null, 2)),
        { level: 6 },
      ];
      meta.anchoredCommentsFile = anchoredCommentsFile;
    }

    notesIndex[rec.topicId] = meta;
  }

  files["notes/index.json"] = [
    strToU8(JSON.stringify(notesIndex, null, 2)),
    { level: 6 },
  ];

  // Pack only referenced binary assets (store already-compressed WebP/JPEG/PNG at level 0 for speed)
  const assetById = new Map<string, StoredAssetRecord>();
  for (const a of allAssets) {
    assetById.set(a.assetId, a);
  }

  for (const assetId of referencedAssetIds) {
    const asset = assetById.get(assetId);
    if (!asset?.blob) continue;
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    const level = asset.mimeType === "image/svg+xml" ? 6 : 0;
    files[`assets/${assetId}`] = [bytes, { level }];
  }

  const zipped = await zipAsync(files);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy.buffer], { type: "application/zip" });
}

/**
 * Unpacks a ZIP-based `.theseus` archive into normalized syllabus tree, notes, and binary assets.
 * Strictly validates ZIP container + manifest + tree.json.
 */
export async function importTheseusArchive(
  file: File,
  fallbackTitle?: string,
): Promise<ImportedTheseusArchive> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  if (!isZipSignature(bytes)) {
    throw new Error("Invalid .theseus file: expected a valid ZIP archive.");
  }

  const entries = await unzipAsync(bytes);

  const manifestBytes = entries["manifest.json"];
  const treeBytes = entries["tree.json"];
  if (!manifestBytes || !treeBytes) {
    throw new Error(
      "Invalid .theseus archive: missing manifest.json or tree.json.",
    );
  }

  let manifest: TheseusArchiveManifest;
  let treeItems: SyllabusItem[];
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
    treeItems = JSON.parse(strFromU8(treeBytes));
  } catch {
    throw new Error("Invalid .theseus archive: corrupted metadata JSON.");
  }

  if (
    !manifest ||
    manifest.format !== THESEUS_ARCHIVE_FORMAT ||
    !Array.isArray(treeItems)
  ) {
    throw new Error("Invalid .theseus archive: unsupported manifest or tree.");
  }

  const syllabusId =
    typeof manifest.id === "string" && manifest.id.trim()
      ? manifest.id.trim()
      : `syllabus-${Date.now()}`;

  const fileName =
    (typeof manifest.fileName === "string" && manifest.fileName.trim()) ||
    fallbackTitle?.trim() ||
    "Untitled Syllabus";

  // 1. Extract binary assets first so we know which asset IDs exist
  const assets: StoredAssetRecord[] = [];
  const knownAssetIds = new Set<string>();
  const now = Date.now();

  for (const [entryPath, entryBytes] of Object.entries(entries)) {
    if (!entryPath.startsWith("assets/") || entryPath.endsWith("/")) continue;
    const assetId = entryPath.slice("assets/".length);
    if (!assetId || assetId.includes("/")) continue;
    const mimeType = inferMimeTypeFromAssetId(assetId);
    const copy = new Uint8Array(entryBytes.byteLength);
    copy.set(entryBytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    knownAssetIds.add(assetId);
    assets.push({
      syllabusId,
      assetId,
      blob,
      mimeType,
      size: blob.size,
      createdAt: now,
    });
  }

  // 2. Extract notes + optional subComments
  const notes: StoredNoteRecord[] = [];
  const indexBytes = entries["notes/index.json"];
  if (indexBytes) {
    try {
      const notesIndex = JSON.parse(strFromU8(indexBytes)) as Record<
        string,
        ArchiveNoteMeta
      >;
      if (notesIndex && typeof notesIndex === "object") {
        for (const [topicId, meta] of Object.entries(notesIndex)) {
          if (!meta || typeof meta.file !== "string") continue;
          const mdBytes = entries[`notes/${meta.file}`];
          const rawMd = mdBytes ? strFromU8(mdBytes) : "";
          const content = rewriteArchivePathsToAppUris(rawMd, knownAssetIds);

          let subComments: NoteComment[] | undefined;
          if (meta.commentsFile) {
            const commentsBytes = entries[`notes/${meta.commentsFile}`];
            if (commentsBytes) {
              try {
                const parsedComments = JSON.parse(
                  strFromU8(commentsBytes),
                ) as NoteComment[];
                if (Array.isArray(parsedComments)) {
                  subComments = parsedComments.map((c) => ({
                    ...c,
                    content: rewriteArchivePathsToAppUris(
                      c.content || "",
                      knownAssetIds,
                    ),
                  }));
                }
              } catch {}
            }
          }

          let anchoredComments: AnchoredComment[] | undefined;
          if (meta.anchoredCommentsFile) {
            const anchoredBytes =
              entries[`notes/${meta.anchoredCommentsFile}`];
            if (anchoredBytes) {
              try {
                const parsedAnchored = JSON.parse(
                  strFromU8(anchoredBytes),
                ) as AnchoredComment[];
                if (Array.isArray(parsedAnchored)) {
                  anchoredComments = parsedAnchored.map((c) => ({
                    ...c,
                    anchorSrc:
                      typeof c.anchorSrc === "string" && c.anchorSrc
                        ? rewriteArchivePathsToAppUris(
                            c.anchorSrc,
                            knownAssetIds,
                          )
                        : undefined,
                  }));
                }
              } catch {}
            }
          }

          const note: TopicNote = {
            id: meta.id || `note-${topicId}`,
            title: meta.title || "",
            content,
            updatedAt: meta.updatedAt || "",
            ...(subComments !== undefined ? { subComments } : {}),
            ...(anchoredComments !== undefined ? { anchoredComments } : {}),
          };

          notes.push({
            syllabusId,
            topicId,
            note,
          });
        }
      }
    } catch {
      throw new Error("Invalid .theseus archive: corrupted notes index.");
    }
  }

  const syllabus: SyllabusData = {
    id: syllabusId,
    fileName,
    lastModified: manifest.lastModified || "Just now",
    updatedAt: now,
    items: stripNotesFromItems(treeItems),
    isDraft: false,
  };

  return { syllabus, notes, assets };
}
