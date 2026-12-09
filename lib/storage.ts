import {
  DeletedSyllabusSnapshot,
  StoredAssetRecord,
  StoredNoteRecord,
  SyllabusData,
  SyllabusItem,
  TopicNote,
} from "@/types/syllabus";
import { LLMProvider, AIConfig } from "@/types/ai";
import { stripModulePrefix } from "./syllabusUtils";
import {
  dbDeleteSyllabusCascade,
  dbGetAllSyllabi,
  dbGetAssetsForSyllabus,
  dbGetNote,
  dbGetNotesForSyllabus,
  dbGetSyllabus,
  dbPutNote,
  dbPutSyllabus,
  dbWriteSyllabusBundle,
  isQuotaExceededError,
} from "./db";
import {
  extractDataUrlsInMarkdown,
  revokeSyllabusAssetUrls,
} from "./assets";

const ACTIVE_ID_KEY = "theseus_active_syllabus_id";
const AI_CONFIG_STORAGE = "theseus_ai_config";
const PENDING_TOAST_KEY = "theseus_pending_toast";

export function detectProviderFromKey(key: string): LLMProvider {
  const trimmed = key.trim();
  if (trimmed.startsWith("AIza")) return "gemini";
  if (trimmed.startsWith("sk-ant-")) return "anthropic";
  if (trimmed.startsWith("sk-or-")) return "openrouter";
  if (trimmed.startsWith("gsk_")) return "groq";
  if (trimmed.startsWith("sk-")) return "openai";
  return "gemini";
}

export function getDefaultModelForProvider(provider: LLMProvider): string {
  switch (provider) {
    case "gemini":
      return "gemini-3.8-flash";
    case "openai":
      return "gpt-4o-mini";
    case "anthropic":
      return "claude-3-5-haiku-20241022";
    case "openrouter":
      return "openai/gpt-4o-mini";
    case "groq":
      return "llama-3.3-70b-versatile";
    case "custom":
      return "gpt-4o-mini";
    default:
      return "gemini-3.8-flash";
  }
}

export function getAIConfig(): AIConfig {
  if (typeof window === "undefined") {
    return { provider: "gemini", apiKey: "", model: "gemini-3.8-flash" };
  }
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.apiKey !== undefined) return parsed;
    }
  } catch {}

  return {
    provider: "gemini",
    apiKey: "",
    model: getDefaultModelForProvider("gemini"),
  };
}

export function saveAIConfig(config: AIConfig): boolean {
  if (typeof window === "undefined") return false;
  const cleanConfig: AIConfig = {
    ...config,
    apiKey: config.apiKey.trim(),
    model: (config.model || getDefaultModelForProvider(config.provider)).trim(),
    baseURL: config.baseURL?.trim(),
  };
  try {
    localStorage.setItem(AI_CONFIG_STORAGE, JSON.stringify(cleanConfig));
    return true;
  } catch (err) {
    console.error("Failed to save AI config to localStorage:", err);
    return false;
  }
}

export function getApiKey(): string {
  if (typeof window === "undefined") return "";
  return getAIConfig().apiKey;
}

export function saveApiKey(key: string): boolean {
  if (typeof window === "undefined") return false;
  const trimmed = key.trim();
  const provider = detectProviderFromKey(trimmed);
  return saveAIConfig({
    provider,
    apiKey: trimmed,
    model: getDefaultModelForProvider(provider),
  });
}

export function removeApiKey(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(AI_CONFIG_STORAGE);
  } catch (err) {
    console.error("Failed to remove AI config from localStorage:", err);
  }
}

export function getActiveSyllabusId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(ACTIVE_ID_KEY) || null;
  } catch {
    return null;
  }
}

export function setActiveSyllabusId(id: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    localStorage.setItem(ACTIVE_ID_KEY, id);
    return true;
  } catch (err) {
    console.error("Failed to persist active syllabus ID:", err);
    return false;
  }
}

export function setPendingToast(message: string): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(PENDING_TOAST_KEY, message);
  } catch {}
}

export function consumePendingToast(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const msg = sessionStorage.getItem(PENDING_TOAST_KEY);
    if (msg) {
      sessionStorage.removeItem(PENDING_TOAST_KEY);
      return msg;
    }
  } catch {}
  return null;
}

// ---------------------------------------------------------------------------
// Tree normalization helpers (decouple notes from tree records)
// ---------------------------------------------------------------------------

export function stripNotesFromItems(
  items: SyllabusItem[],
  resetHasNote = false,
): SyllabusItem[] {
  return items.map((item) => {
    const { note: _omit, children, ...rest } = item;
    return {
      ...rest,
      hasNote: resetHasNote ? false : Boolean(item.hasNote),
      ...(children && children.length > 0
        ? { children: stripNotesFromItems(children, resetHasNote) }
        : {}),
    };
  });
}

export function extractInlineNotesFromItems(
  syllabusId: string,
  items: SyllabusItem[],
): { strippedItems: SyllabusItem[]; notes: StoredNoteRecord[] } {
  const notes: StoredNoteRecord[] = [];

  function walk(list: SyllabusItem[]): SyllabusItem[] {
    return list.map((item) => {
      const { note, children, ...rest } = item;
      if (note && typeof note === "object") {
        notes.push({
          syllabusId,
          topicId: item.id,
          note: {
            ...note,
            id: note.id || `note-${item.id}`,
            title: note.title || item.title,
            content: typeof note.content === "string" ? note.content : "",
            updatedAt: note.updatedAt || "",
          },
        });
      }
      const nextChildren =
        children && children.length > 0 ? walk(children) : undefined;
      return {
        ...rest,
        hasNote: Boolean(item.hasNote || note !== undefined),
        ...(nextChildren ? { children: nextChildren } : {}),
      };
    });
  }

  return { strippedItems: walk(items), notes };
}

function hasAnyNotesFlag(items: SyllabusItem[]): boolean {
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (item.hasNote) return true;
    if (Array.isArray(item.children) && hasAnyNotesFlag(item.children)) {
      return true;
    }
  }
  return false;
}

function shouldKeepSyllabus(s: SyllabusData): boolean {
  if (!s || !s.id) return false;
  if (Array.isArray(s.items) && hasAnyNotesFlag(s.items)) return true;
  if (
    !s.isDraft &&
    !(
      s.items?.length === 0 &&
      (s.fileName === "New Syllabus" || s.fileName === "Untitled Syllabus")
    )
  ) {
    return true;
  }
  if (
    s.items &&
    s.items.length > 0 &&
    s.fileName !== "New Syllabus" &&
    s.fileName !== "Untitled Syllabus"
  ) {
    return true;
  }
  return false;
}

function recoverSyllabusTitle(s: SyllabusData): SyllabusData {
  const firstTopic = s.items?.[0]?.title || "";
  if (
    (s.fileName === "Imported Syllabus" || !s.fileName) &&
    s.items &&
    s.items.length > 0 &&
    firstTopic
  ) {
    return {
      ...s,
      fileName: stripModulePrefix(firstTopic),
    };
  }
  return s;
}

// ---------------------------------------------------------------------------
// IndexedDB Syllabi, Notes & Assets Operations
// ---------------------------------------------------------------------------

export interface SaveSyllabusResult {
  id: string;
  saved: boolean;
  error?: "quota" | "storage";
  warning?: string;
}

export async function getSavedSyllabi(
  includeDrafts: boolean = false,
): Promise<SyllabusData[]> {
  if (typeof window === "undefined") return [];
  try {
    const all = await dbGetAllSyllabi();
    const normalized = all.filter((s) => Boolean(s && s.id)).map(recoverSyllabusTitle);
    if (includeDrafts) return normalized;
    return normalized.filter(shouldKeepSyllabus);
  } catch (err) {
    console.error("Failed to load syllabi from IndexedDB:", err);
    return [];
  }
}

export async function getSyllabusById(id: string): Promise<SyllabusData | null> {
  if (typeof window === "undefined") return null;
  try {
    const s = await dbGetSyllabus(id);
    return s ? recoverSyllabusTitle(s) : null;
  } catch (err) {
    console.error("Failed to load syllabus by ID from IndexedDB:", err);
    return null;
  }
}

export async function cleanupUnusedDrafts(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const all = await dbGetAllSyllabi();
    for (const s of all) {
      if (!shouldKeepSyllabus(s)) {
        await dbDeleteSyllabusCascade(s.id);
        revokeSyllabusAssetUrls(s.id);
      }
    }
  } catch (err) {
    console.warn("Failed to cleanup unused drafts:", err);
  }
}

/**
 * Persists only the lightweight syllabus metadata and tree structure to IndexedDB.
 * Notes and image assets live in separate stores and are not touched here.
 */
export async function saveSyllabusTree(
  syllabus: SyllabusData,
): Promise<SaveSyllabusResult> {
  if (typeof window === "undefined") {
    return { id: syllabus.id, saved: true };
  }

  const record: SyllabusData = {
    ...syllabus,
    items: stripNotesFromItems(syllabus.items || []),
    lastModified: "Just now",
    updatedAt: Date.now(),
  };

  try {
    await dbPutSyllabus(record);
    setActiveSyllabusId(record.id);
    return { id: record.id, saved: true };
  } catch (err) {
    const isQuota = isQuotaExceededError(err);
    console.error(
      isQuota
        ? "Failed to write syllabus tree to IndexedDB: quota exceeded."
        : "Failed to write syllabus tree to IndexedDB:",
      err,
    );
    return {
      id: record.id,
      saved: false,
      error: isQuota ? "quota" : "storage",
    };
  }
}

/**
 * Ingests a full syllabus (from ZIP archive, JSON file, AI, or clipboard paste).
 * Splits inline notes into the `notes` store and converts any embedded `data:image/...`
 * URLs into compressed WebP Blobs inside the `assets` store.
 *
 * If full note/image ingestion fails, automatically falls back to saving the
 * barebones syllabus tree and returns a descriptive warning message.
 */
export async function ingestSyllabus(
  syllabus: SyllabusData,
  options?: {
    notes?: StoredNoteRecord[];
    assets?: StoredAssetRecord[];
    fallbackToBarebonesOnFailure?: boolean;
  },
): Promise<SaveSyllabusResult> {
  if (typeof window === "undefined") {
    return { id: syllabus.id, saved: true };
  }

  const targetId = syllabus.id || `syllabus-${Date.now()}`;
  const { strippedItems, notes: inlineNotes } = extractInlineNotesFromItems(
    targetId,
    syllabus.items || [],
  );

  // Merge explicitly provided notes (e.g. from ZIP archive) with any inline notes
  const mergedNotesMap = new Map<string, StoredNoteRecord>();
  for (const n of inlineNotes) {
    mergedNotesMap.set(n.topicId, { ...n, syllabusId: targetId });
  }
  if (options?.notes) {
    for (const n of options.notes) {
      mergedNotesMap.set(n.topicId, { ...n, syllabusId: targetId });
    }
  }

  const assetsMap = new Map<string, StoredAssetRecord>();
  if (options?.assets) {
    for (const a of options.assets) {
      assetsMap.set(a.assetId, { ...a, syllabusId: targetId });
    }
  }

  let failedImageConversions = 0;
  const processedNotes: StoredNoteRecord[] = [];

  try {
    for (const rec of mergedNotesMap.values()) {
      const { note } = rec;
      const contentRes = await extractDataUrlsInMarkdown(
        targetId,
        note.content || "",
      );
      failedImageConversions += contentRes.failedCount;
      for (const a of contentRes.assets) {
        assetsMap.set(a.assetId, a);
      }

      let processedSubComments = note.subComments;
      if (Array.isArray(note.subComments) && note.subComments.length > 0) {
        processedSubComments = [];
        for (const comment of note.subComments) {
          const cRes = await extractDataUrlsInMarkdown(
            targetId,
            comment.content || "",
          );
          failedImageConversions += cRes.failedCount;
          for (const a of cRes.assets) {
            assetsMap.set(a.assetId, a);
          }
          processedSubComments.push({
            ...comment,
            content: cRes.markdown,
          });
        }
      }

      processedNotes.push({
        syllabusId: targetId,
        topicId: rec.topicId,
        note: {
          ...note,
          content: contentRes.markdown,
          ...(processedSubComments !== undefined
            ? { subComments: processedSubComments }
            : {}),
        },
      });
    }

    const treeRecord: SyllabusData = {
      ...syllabus,
      id: targetId,
      items: strippedItems,
      lastModified: "Just now",
      updatedAt: Date.now(),
    };

    await dbWriteSyllabusBundle(
      treeRecord,
      processedNotes,
      Array.from(assetsMap.values()),
    );
    setActiveSyllabusId(targetId);

    return {
      id: targetId,
      saved: true,
      ...(failedImageConversions > 0
        ? {
            warning:
              "Some embedded images could not be imported due to size or format.",
          }
        : {}),
    };
  } catch (err) {
    console.error("Full syllabus ingestion failed:", err);

    if (options?.fallbackToBarebonesOnFailure) {
      try {
        const barebonesRecord: SyllabusData = {
          ...syllabus,
          id: targetId,
          items: stripNotesFromItems(syllabus.items || [], true),
          lastModified: "Just now",
          updatedAt: Date.now(),
        };
        await dbPutSyllabus(barebonesRecord);
        setActiveSyllabusId(targetId);
        return {
          id: targetId,
          saved: true,
          warning:
            "Imported syllabus tree only — notes/images could not be pasted due to size or storage limits.",
        };
      } catch (fallbackErr) {
        const isQuota = isQuotaExceededError(fallbackErr);
        return {
          id: targetId,
          saved: false,
          error: isQuota ? "quota" : "storage",
        };
      }
    }

    const isQuota = isQuotaExceededError(err);
    return {
      id: targetId,
      saved: false,
      error: isQuota ? "quota" : "storage",
    };
  }
}

export async function getNoteForTopic(
  syllabusId: string,
  topicId: string,
): Promise<TopicNote | null> {
  if (typeof window === "undefined" || !syllabusId || !topicId) return null;
  try {
    const rec = await dbGetNote(syllabusId, topicId);
    return rec?.note ?? null;
  } catch (err) {
    console.error("Failed to read topic note from IndexedDB:", err);
    return null;
  }
}

export async function getAllNotesForSyllabus(
  syllabusId: string,
): Promise<StoredNoteRecord[]> {
  if (typeof window === "undefined" || !syllabusId) return [];
  try {
    return await dbGetNotesForSyllabus(syllabusId);
  } catch (err) {
    console.error("Failed to load syllabus notes from IndexedDB:", err);
    return [];
  }
}

export async function getAllAssetsForSyllabus(
  syllabusId: string,
): Promise<StoredAssetRecord[]> {
  if (typeof window === "undefined" || !syllabusId) return [];
  try {
    return await dbGetAssetsForSyllabus(syllabusId);
  } catch (err) {
    console.error("Failed to load syllabus assets from IndexedDB:", err);
    return [];
  }
}

export async function saveNoteForTopic(
  syllabusId: string,
  topicId: string,
  note: TopicNote,
): Promise<{ saved: boolean; error?: "quota" | "storage" }> {
  if (typeof window === "undefined" || !syllabusId || !topicId) {
    return { saved: true };
  }
  try {
    await dbPutNote({
      syllabusId,
      topicId,
      note,
    });
    return { saved: true };
  } catch (err) {
    const isQuota = isQuotaExceededError(err);
    console.error(
      isQuota
        ? "Failed to save note to IndexedDB: quota exceeded."
        : "Failed to save note to IndexedDB:",
      err,
    );
    return {
      saved: false,
      error: isQuota ? "quota" : "storage",
    };
  }
}

export async function deleteSyllabus(id: string): Promise<{
  remaining: SyllabusData[];
  deletedSnapshot: DeletedSyllabusSnapshot | null;
}> {
  if (typeof window === "undefined") {
    return { remaining: [], deletedSnapshot: null };
  }

  let deletedSnapshot: DeletedSyllabusSnapshot | null = null;
  try {
    const existing = await dbGetSyllabus(id);
    if (existing) {
      const [notes, assets] = await Promise.all([
        dbGetNotesForSyllabus(id),
        dbGetAssetsForSyllabus(id),
      ]);
      deletedSnapshot = { syllabus: existing, notes, assets };
    }
    await dbDeleteSyllabusCascade(id);
    revokeSyllabusAssetUrls(id);
  } catch (err) {
    console.error("Failed to delete syllabus from IndexedDB:", err);
  }

  const remaining = await getSavedSyllabi();
  return { remaining, deletedSnapshot };
}

export async function restoreSyllabus(
  snapshot: DeletedSyllabusSnapshot,
): Promise<SyllabusData[]> {
  if (typeof window === "undefined") return [];
  try {
    await dbWriteSyllabusBundle(
      snapshot.syllabus,
      snapshot.notes,
      snapshot.assets,
    );
  } catch (err) {
    console.error("Failed to restore syllabus to IndexedDB:", err);
  }
  return getSavedSyllabi();
}
