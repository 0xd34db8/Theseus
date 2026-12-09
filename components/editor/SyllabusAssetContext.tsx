"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import {
  getCachedAssetObjectUrl,
  isAssetUri,
  resolveAssetObjectUrl,
} from "@/lib/assets";

const SyllabusAssetContext = createContext<string>("");

export const SyllabusAssetProvider: React.FC<{
  syllabusId: string;
  children: React.ReactNode;
}> = ({ syllabusId, children }) => {
  return (
    <SyllabusAssetContext.Provider value={syllabusId}>
      {children}
    </SyllabusAssetContext.Provider>
  );
};

export function useSyllabusId(): string {
  return useContext(SyllabusAssetContext);
}

/**
 * Resolves `theseus-asset://<assetId>` URIs into local Blob ObjectURLs for rendering.
 * Non-asset URLs (http/https/data/blob) pass through unchanged.
 */
export function useResolvedAssetUrl(src: string | undefined | null): string {
  const syllabusId = useSyllabusId();
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (!src) return "";
    if (!isAssetUri(src)) return src;
    return getCachedAssetObjectUrl(syllabusId, src) || "";
  });

  useEffect(() => {
    if (!src) {
      setResolvedUrl("");
      return;
    }

    if (!isAssetUri(src)) {
      setResolvedUrl(src);
      return;
    }

    const cached = getCachedAssetObjectUrl(syllabusId, src);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }

    let cancelled = false;
    resolveAssetObjectUrl(syllabusId, src).then((url) => {
      if (!cancelled) {
        setResolvedUrl(url || "");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [syllabusId, src]);

  return resolvedUrl;
}
