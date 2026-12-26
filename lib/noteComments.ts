import type { AnchoredComment } from "@/types/syllabus";

export interface CommentTargetDescriptor {
  targetType: string;
  text: string;
  src?: string;
}

export interface PositionedCommentTarget extends CommentTargetDescriptor {
  pos: number;
  end: number;
}

export type MappedTargetStatus = "alive" | "deleted" | "emptied";

const MAX_ANCHOR_TEXT_LENGTH = 160;

/**
 * Normalizes block or selection text for reliable comment anchor storage and matching.
 */
export function normalizeAnchorText(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_ANCHOR_TEXT_LENGTH) return collapsed;
  return collapsed.slice(0, MAX_ANCHOR_TEXT_LENGTH).trimEnd();
}

/**
 * Formats a concise human-readable timestamp for anchored comments.
 */
export function formatCommentTimestamp(date: Date = new Date()): string {
  return (
    date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }) +
    ", " +
    date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })
  );
}

/**
 * Computes the 0-based occurrence index of the target at `targetIndex` among all targets
 * sharing the same `(targetType, normalized anchor key)`.
 */
export function computeTargetOccurrence(
  targets: CommentTargetDescriptor[],
  targetIndex: number,
): number {
  const target = targets[targetIndex];
  if (!target) return 0;
  const targetNorm = normalizeAnchorText(target.text);
  const targetSrc = target.src || "";
  let count = 0;
  for (let i = 0; i < targetIndex; i++) {
    const candidate = targets[i];
    if (candidate.targetType !== target.targetType) continue;
    if (targetSrc) {
      if ((candidate.src || "") === targetSrc) count++;
    } else if (normalizeAnchorText(candidate.text) === targetNorm) {
      count++;
    }
  }
  return count;
}

/**
 * Returns a stable key grouping identical targets by `(targetType, src)` for media nodes
 * or `(targetType, normalized text)` otherwise.
 */
export function getTargetIdentityKey(target: CommentTargetDescriptor): string {
  return target.src
    ? `${target.targetType}\0src\0${target.src}`
    : `${target.targetType}\0txt\0${normalizeAnchorText(target.text)}`;
}

/**
 * Computes 0-based occurrence indices for every target in a single O(N) pass,
 * grouping by `(targetType, src)` for media nodes and `(targetType, normalized text)` otherwise.
 */
export function computeAllTargetOccurrences(
  targets: CommentTargetDescriptor[],
): number[] {
  const counts = new Map<string, number>();
  const occurrences: number[] = new Array(targets.length);

  for (let i = 0; i < targets.length; i++) {
    const key = getTargetIdentityKey(targets[i]);
    const next = counts.get(key) ?? 0;
    occurrences[i] = next;
    counts.set(key, next + 1);
  }

  return occurrences;
}

function tokenizeForOverlap(normalizedLower: string): string[] {
  const matches = normalizedLower.match(/[a-z0-9]+/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const word of matches) {
    if (word.length >= 3 && !seen.has(word)) {
      seen.add(word);
      tokens.push(word);
    }
  }
  return tokens;
}

/**
 * Resolves an `AnchoredComment` to the best matching index in `targets`, or `-1` if orphaned.
 * Priority: exact media `src` -> exact `(type, text)` -> partial `(type, text)`
 * -> cross-type text match -> same-type word-overlap fallback.
 */
export function resolveCommentTargetIndex(
  targets: CommentTargetDescriptor[],
  comment: AnchoredComment,
): number {
  if (targets.length === 0) return -1;

  const pickByOccurrence = (indices: number[]): number => {
    if (indices.length === 0) return -1;
    const occ = typeof comment.occurrence === "number" ? comment.occurrence : 0;
    return occ >= 0 && occ < indices.length ? indices[occ] : indices[0];
  };

  // 1. Media match (images, YouTube embeds)
  if (comment.anchorSrc) {
    const exactMedia: number[] = [];
    for (let i = 0; i < targets.length; i++) {
      if (
        targets[i].targetType === comment.targetType &&
        targets[i].src === comment.anchorSrc
      ) {
        exactMedia.push(i);
      }
    }
    if (exactMedia.length > 0) return pickByOccurrence(exactMedia);

    const anyMedia: number[] = [];
    for (let i = 0; i < targets.length; i++) {
      if (targets[i].src === comment.anchorSrc) {
        anyMedia.push(i);
      }
    }
    if (anyMedia.length > 0) return pickByOccurrence(anyMedia);
  }

  const anchorNorm = normalizeAnchorText(comment.anchorText || "").toLowerCase();
  if (!anchorNorm) {
    // Fallback for non-media blocks with empty text (e.g. horizontalRule)
    const sameType: number[] = [];
    for (let i = 0; i < targets.length; i++) {
      if (
        targets[i].targetType === comment.targetType &&
        !normalizeAnchorText(targets[i].text) &&
        !targets[i].src
      ) {
        sameType.push(i);
      }
    }
    return pickByOccurrence(sameType);
  }

  const normalizedTexts = targets.map((t) =>
    normalizeAnchorText(t.text).toLowerCase(),
  );

  // 2. Exact (targetType, anchorText) match
  const exactText: number[] = [];
  for (let i = 0; i < targets.length; i++) {
    if (
      targets[i].targetType === comment.targetType &&
      normalizedTexts[i] === anchorNorm
    ) {
      exactText.push(i);
    }
  }
  if (exactText.length > 0) return pickByOccurrence(exactText);

  // 3. Partial match within same targetType (covers inline text selections and minor edits)
  const partialSameType: number[] = [];
  for (let i = 0; i < targets.length; i++) {
    if (targets[i].targetType !== comment.targetType) continue;
    const candidate = normalizedTexts[i];
    if (
      candidate &&
      (candidate.includes(anchorNorm) ||
        (anchorNorm.length >= 8 && anchorNorm.includes(candidate)))
    ) {
      partialSameType.push(i);
    }
  }
  if (partialSameType.length > 0) return pickByOccurrence(partialSameType);

  // 4. Cross-type text match (covers converting paragraph <-> heading <-> list item)
  const crossTypeExact: number[] = [];
  const crossTypePartial: number[] = [];
  for (let i = 0; i < targets.length; i++) {
    const candidate = normalizedTexts[i];
    if (!candidate) continue;
    if (candidate === anchorNorm) {
      crossTypeExact.push(i);
    } else if (
      candidate.includes(anchorNorm) ||
      (anchorNorm.length >= 8 && anchorNorm.includes(candidate))
    ) {
      crossTypePartial.push(i);
    }
  }
  if (crossTypeExact.length > 0) return pickByOccurrence(crossTypeExact);
  if (crossTypePartial.length > 0) return pickByOccurrence(crossTypePartial);

  // 5. Same-type token-overlap fallback (keeps comments attached after minor middle-of-sentence edits)
  if (anchorNorm.length >= 6) {
    const anchorTokens = tokenizeForOverlap(anchorNorm);
    if (anchorTokens.length >= 2) {
      let bestOverlap = 0;
      let tiedIndices: number[] = [];

      for (let i = 0; i < targets.length; i++) {
        if (targets[i].targetType !== comment.targetType) continue;
        const candidate = normalizedTexts[i];
        if (!candidate) continue;
        const candidateTokens = new Set(tokenizeForOverlap(candidate));
        if (candidateTokens.size === 0) continue;

        let overlap = 0;
        for (const token of anchorTokens) {
          if (candidateTokens.has(token)) overlap++;
        }

        if (overlap / anchorTokens.length >= 0.5) {
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            tiedIndices = [i];
          } else if (overlap === bestOverlap) {
            tiedIndices.push(i);
          }
        }
      }

      if (tiedIndices.length > 0) {
        return pickByOccurrence(tiedIndices);
      }
    }
  }

  return -1;
}

/**
 * Groups comments by their resolved target index and separates any orphaned comments.
 */
export function groupCommentsByTarget(
  targets: CommentTargetDescriptor[],
  comments: AnchoredComment[],
): {
  byTargetIndex: Map<number, AnchoredComment[]>;
  orphans: AnchoredComment[];
} {
  const byTargetIndex = new Map<number, AnchoredComment[]>();
  const orphans: AnchoredComment[] = [];

  for (const comment of comments) {
    const idx = resolveCommentTargetIndex(targets, comment);
    if (idx === -1) {
      orphans.push(comment);
      continue;
    }
    const existing = byTargetIndex.get(idx);
    if (existing) {
      existing.push(comment);
    } else {
      byTargetIndex.set(idx, [comment]);
    }
  }

  return { byTargetIndex, orphans };
}

/**
 * Prunes anchored comments whose attached element was deleted, emptied, or removed via pure deletion.
 * Preserves pre-existing orphaned comments, block moves/reorders, block type conversions, and rewritten text.
 * Returns the original `comments` reference when nothing is pruned.
 */
export function pruneDeletedElementComments(
  comments: AnchoredComment[],
  oldTargets: PositionedCommentTarget[],
  newTargets: PositionedCommentTarget[],
  getMappedStatus: (target: PositionedCommentTarget) => MappedTargetStatus,
  isPureDeletionInTarget?: (target: PositionedCommentTarget) => boolean,
): AnchoredComment[] {
  if (comments.length === 0) return comments;

  const countByKey = (targets: PositionedCommentTarget[]) => {
    const counts = new Map<string, number>();
    for (const target of targets) {
      const key = getTargetIdentityKey(target);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };

  let oldKeyCounts: Map<string, number> | null = null;
  let newKeyCounts: Map<string, number> | null = null;

  const kept: AnchoredComment[] = [];
  let changed = false;

  for (const comment of comments) {
    const oldIdx = resolveCommentTargetIndex(oldTargets, comment);
    if (oldIdx === -1) {
      kept.push(comment);
      continue;
    }

    const oldTarget = oldTargets[oldIdx];
    const newIdx = resolveCommentTargetIndex(newTargets, comment);
    const status = getMappedStatus(oldTarget);

    if (newIdx === -1) {
      if (
        status === "deleted" ||
        status === "emptied" ||
        (status === "alive" && Boolean(isPureDeletionInTarget?.(oldTarget)))
      ) {
        changed = true;
        continue;
      }
      kept.push(comment);
      continue;
    }

    if (status === "deleted") {
      if (!oldKeyCounts) oldKeyCounts = countByKey(oldTargets);
      if (!newKeyCounts) newKeyCounts = countByKey(newTargets);
      const key = getTargetIdentityKey(oldTarget);
      if ((newKeyCounts.get(key) ?? 0) < (oldKeyCounts.get(key) ?? 0)) {
        changed = true;
        continue;
      }
    }

    kept.push(comment);
  }

  return changed ? kept : comments;
}
