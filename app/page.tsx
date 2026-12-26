"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { AppHeader } from "@/components/layout/AppHeader";
import { ApiKeyModal } from "@/components/modals/ApiKeyModal";
import { RecentFileCard } from "@/components/home/RecentFileCard";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import {
  getSavedSyllabi,
  ingestSyllabus,
  setActiveSyllabusId,
  deleteSyllabus,
  restoreSyllabus,
  getApiKey,
  getAIConfig,
  cleanupUnusedDrafts,
  setPendingToast,
} from "@/lib/storage";
import { importTheseusArchive } from "@/lib/archive";
import {
  parseRawTextToSyllabus,
  createStarterSyllabus,
  tryParseSyllabusJsonWithFallback,
  detectAttemptedJsonOrTheseus,
} from "@/lib/parser";
import {
  formatSyllabusWithAI,
  getSyllabusTreePrompt,
} from "@/lib/ai";
import { processSyllabusFile } from "@/lib/fileUtils";
import { rememberSyllabusFileHandle } from "@/lib/syllabusUtils";
import {
  DeletedSyllabusSnapshot,
  StoredAssetRecord,
  StoredNoteRecord,
  SyllabusData,
} from "@/types/syllabus";
import { SliderToggle } from "@/components/ui/SliderToggle";
import { TooltipBubble } from "@/components/ui/TooltipBubble";
import { Toast } from "@/components/ui/Toast";
import {
  Upload,
  ArrowRight,
  BookOpen,
  Key,
  Loader2,
  AlertCircle,
  FileText,
  Copy,
  Check,
  Undo2,
} from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const [syllabi, setSyllabi] = useState<SyllabusData[]>([]);
  const [rawText, setRawText] = useState("");
  const [activeTab, setActiveTab] = useState<"file" | "text">("file");
  const [dragOver, setDragOver] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [hasCopiedTreePrompt, setHasCopiedTreePrompt] = useState(false);
  const [coreSyllabusOnly, setCoreSyllabusOnly] = useState(true);
  const [verbatimMode, setVerbatimMode] = useState(true);
  const [isOpeningSyllabus, setIsOpeningSyllabus] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const isProcessingPasteRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const showToast = (message: string) => {
    setToastMessage(message);
  };

  // Undo deletion state
  const [lastDeletedSyllabus, setLastDeletedSyllabus] =
    useState<DeletedSyllabusSnapshot | null>(null);

  useEffect(() => {
    document.title = "Theseus";
  }, []);

  // AI & Processing state
  const [isFormatting, setIsFormatting] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Timer for loading progress
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isFormatting) {
      setElapsedSeconds(0);
      interval = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isFormatting]);

  // Compute smooth progress percentage based on elapsed seconds
  const progressPct = isFormatting
    ? Math.min(15 + Math.floor(Math.log(elapsedSeconds + 1) * 28), 95)
    : 0;

  // API Key management
  const [apiKey, setApiKey] = useState<string>("");
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const isApiKeyModalOpenRef = useRef(false);
  isApiKeyModalOpenRef.current = isApiKeyModalOpen;

  useEffect(() => {
    let cancelled = false;
    isProcessingPasteRef.current = false;
    setApiKey(getApiKey());
    (async () => {
      await cleanupUnusedDrafts();
      const loaded = await getSavedSyllabi();
      if (!cancelled) {
        setSyllabi(loaded);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openSyllabusInEditor = async (
    syllabusData: SyllabusData,
    options?: {
      notes?: StoredNoteRecord[];
      assets?: StoredAssetRecord[];
      fallbackToBarebonesOnFailure?: boolean;
      warning?: string;
      fileHandle?: FileSystemFileHandle;
    },
  ) => {
    setIsOpeningSyllabus(true);
    const result = await ingestSyllabus(syllabusData, {
      notes: options?.notes,
      assets: options?.assets,
      fallbackToBarebonesOnFailure: options?.fallbackToBarebonesOnFailure,
    });
    if (!result.saved) {
      isProcessingPasteRef.current = false;
      setIsOpeningSyllabus(false);
      showToast(
        result.error === "quota"
          ? "Storage full: could not save syllabus. Delete unused files or export a .theseus backup."
          : "Could not save syllabus to browser storage.",
      );
      return;
    }
    if (options?.fileHandle) {
      await rememberSyllabusFileHandle(result.id, options.fileHandle);
    }
    const notice = options?.warning || result.warning;
    if (notice) {
      setPendingToast(notice);
    }
    setActiveSyllabusId(result.id);
    router.push("/edit");
  };

  // Process pasted text: parses full JSON (including notes/images when possible),
  // falling back to barebones tree with a toast only if the full payload cannot be pasted.
  const processPastedText = (text: string): boolean => {
    if (!text || typeof text !== "string" || isProcessingPasteRef.current)
      return false;
    const parsedResult = tryParseSyllabusJsonWithFallback(text);
    if (parsedResult) {
      isProcessingPasteRef.current = true;
      void openSyllabusInEditor(parsedResult.syllabus, {
        fallbackToBarebonesOnFailure: true,
        warning: parsedResult.warning,
      });
      return true;
    }

    const attempted = detectAttemptedJsonOrTheseus(text);
    if (attempted === "theseus") {
      showToast("Invalid .theseus File");
    } else if (attempted === "json") {
      showToast("Invalid JSON");
    }

    return false;
  };

  // Universal paste detector: single window listener; bypasses ApiKeyModal and <input> fields
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.focus();
    }

    const shouldBypassTarget = (target: EventTarget | null) => {
      if (isApiKeyModalOpenRef.current) return true;
      const el = target as HTMLElement | null;
      if (!el) return false;
      if (el.tagName === "INPUT" || el.closest('[data-modal="true"]')) {
        return true;
      }
      return false;
    };

    const handlePasteEvent = async (e: ClipboardEvent) => {
      if (isProcessingPasteRef.current || shouldBypassTarget(e.target)) return;

      let pastedText =
        e.clipboardData?.getData("text/plain") ||
        e.clipboardData?.getData("text") ||
        "";

      if (
        !pastedText &&
        navigator.clipboard &&
        typeof navigator.clipboard.readText === "function"
      ) {
        try {
          pastedText = await navigator.clipboard.readText();
        } catch {}
      }

      if (pastedText && processPastedText(pastedText)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleGlobalKeyDown = async (e: KeyboardEvent) => {
      if (isProcessingPasteRef.current || shouldBypassTarget(e.target)) return;
      const isPasteShortcut =
        (e.metaKey || e.ctrlKey) &&
        (e.key?.toLowerCase() === "v" || e.code === "KeyV");

      if (!isPasteShortcut) return;

      const target = e.target as HTMLElement | null;
      const isInputOrTextarea =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA");

      if (
        !isInputOrTextarea &&
        navigator.clipboard &&
        typeof navigator.clipboard.readText === "function"
      ) {
        try {
          const clipboardText = await navigator.clipboard.readText();
          if (clipboardText && !isProcessingPasteRef.current) {
            if (processPastedText(clipboardText)) {
              e.preventDefault();
              e.stopPropagation();
            }
          }
        } catch {}
      }
    };

    window.addEventListener("paste", handlePasteEvent, true);
    window.addEventListener("keydown", handleGlobalKeyDown, true);

    return () => {
      window.removeEventListener("paste", handlePasteEvent, true);
      window.removeEventListener("keydown", handleGlobalKeyDown, true);
    };
  }, [router]);

  const handleCopyTreePrompt = async () => {
    const prompt = getSyllabusTreePrompt({
      rawText: activeTab === "text" && rawText.trim() ? rawText : undefined,
      coreOnly: coreSyllabusOnly,
      nonVerbatim: !verbatimMode,
    });
    try {
      await navigator.clipboard.writeText(prompt);
      setHasCopiedTreePrompt(true);
      setTimeout(() => setHasCopiedTreePrompt(false), 2500);
    } catch (err) {
      console.error("Failed to copy prompt:", err);
    }
  };

  const handleOpenSyllabus = (id: string) => {
    setIsOpeningSyllabus(true);
    setActiveSyllabusId(id);
    router.push("/edit");
  };

  const handleDeleteSyllabus = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const { remaining, deletedSnapshot } = await deleteSyllabus(id);
    if (deletedSnapshot) {
      setLastDeletedSyllabus(deletedSnapshot);
    }
    setSyllabi(remaining);
  };

  const handleUndoDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!lastDeletedSyllabus) return;
    const updated = await restoreSyllabus(lastDeletedSyllabus);
    setSyllabi(updated);
    setLastDeletedSyllabus(null);
  };

  const handleSelectedFile = async (
    file: File,
    fileHandle?: FileSystemFileHandle,
  ) => {
    setErrorMessage(null);

    const cleanName = file.name.replace(/\.[^/.]+$/, "");
    const isTheseus = file.name.toLowerCase().endsWith(".theseus");
    const isJson = file.name.toLowerCase().endsWith(".json");

    // 1. ZIP-only .theseus archive
    if (isTheseus) {
      try {
        const archive = await importTheseusArchive(file, cleanName);
        await openSyllabusInEditor(archive.syllabus, {
          notes: archive.notes,
          assets: archive.assets,
          fileHandle,
        });
        return;
      } catch {
        showToast("Invalid .theseus File");
        setUploadedFile(null);
        return;
      }
    }

    // 2. JSON syllabus file
    if (isJson) {
      try {
        const text = await file.text();
        const parsedResult = tryParseSyllabusJsonWithFallback(text, cleanName);
        if (parsedResult) {
          await openSyllabusInEditor(parsedResult.syllabus, {
            fallbackToBarebonesOnFailure: true,
            warning: parsedResult.warning,
          });
          return;
        }
        showToast("Invalid JSON");
        setUploadedFile(null);
        return;
      } catch {
        showToast("Invalid JSON");
        setUploadedFile(null);
        return;
      }
    }

    setUploadedFile(file);
  };

  const triggerFilePicker = async () => {
    if (typeof window !== "undefined" && "showOpenFilePicker" in window) {
      try {
        const handles: FileSystemFileHandle[] = await (
          window as any
        ).showOpenFilePicker({
          multiple: false,
          excludeAcceptAllOption: false,
          types: [
            {
              description: "Syllabus & Theseus Files",
              accept: {
                "application/zip": [".theseus"],
                "application/json": [".json"],
                "application/pdf": [".pdf"],
                "application/msword": [".doc"],
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
                  [".docx"],
                "text/plain": [".txt"],
              },
            },
          ],
        });
        const handle = handles?.[0];
        if (!handle) return;
        const file = await handle.getFile();
        void handleSelectedFile(file, handle);
        return;
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return;
        }
      }
    }
    fileInputRef.current?.click();
  };

  const handleImport = async (useAi = true) => {
    setErrorMessage(null);

    const title = uploadedFile?.name.replace(/\.[^/.]+$/, "") || "New Syllabus";

    // Direct check: if rawText is valid generated JSON, immediately open it without extra processing
    if (activeTab === "text" && rawText.trim()) {
      const directResult = tryParseSyllabusJsonWithFallback(
        rawText.trim(),
        title,
      );
      if (directResult) {
        await openSyllabusInEditor(directResult.syllabus, {
          fallbackToBarebonesOnFailure: true,
          warning: directResult.warning,
        });
        return;
      }

      const attempted = detectAttemptedJsonOrTheseus(rawText);
      if (attempted === "theseus") {
        showToast("Invalid .theseus File");
        return;
      }
      if (attempted === "json") {
        showToast("Invalid JSON");
        return;
      }
    }

    // 1. If using AI but no API key configured, prompt user to enter one
    if (useAi && !apiKey) {
      setIsApiKeyModalOpen(true);
      return;
    }

    setIsFormatting(true);
    setStatusMessage(
      useAi ? "Formatting syllabus with AI..." : "Parsing syllabus locally...",
    );

    try {
      let resultSyllabus: SyllabusData | null = null;
      let archiveNotes: StoredNoteRecord[] | undefined;
      let archiveAssets: StoredAssetRecord[] | undefined;

      if (activeTab === "file") {
        if (uploadedFile) {
          const isTheseus = uploadedFile.name.toLowerCase().endsWith(".theseus");
          const isJson = uploadedFile.name.toLowerCase().endsWith(".json");

          setStatusMessage("Reading file contents...");
          const processed = await processSyllabusFile(uploadedFile);

          if (processed.theseusArchive) {
            resultSyllabus = processed.theseusArchive.syllabus;
            archiveNotes = processed.theseusArchive.notes;
            archiveAssets = processed.theseusArchive.assets;
          } else if (processed.isJson && processed.jsonData) {
            resultSyllabus = {
              ...processed.jsonData,
              fileName: title,
              lastModified: "Just now",
            };
          } else if (isTheseus || isJson) {
            showToast(isTheseus ? "Invalid .theseus File" : "Invalid JSON");
            return;
          } else if (!useAi) {
            resultSyllabus = processed.text
              ? parseRawTextToSyllabus(processed.text, title)
              : createStarterSyllabus(title);
          } else if (processed.pdfBase64) {
            setStatusMessage("AI is structuring syllabus tree...");
            resultSyllabus = await formatSyllabusWithAI(
              {
                fileData: {
                  base64: processed.pdfBase64,
                  mimeType: "application/pdf",
                },
                preferredTitle: title,
                coreOnly: coreSyllabusOnly,
                nonVerbatim: !verbatimMode,
              },
              getAIConfig(),
            );
          } else if (processed.text) {
            setStatusMessage("AI is structuring syllabus tree...");
            resultSyllabus = await formatSyllabusWithAI(
              {
                text: processed.text,
                preferredTitle: title,
                coreOnly: coreSyllabusOnly,
                nonVerbatim: !verbatimMode,
              },
              getAIConfig(),
            );
          } else {
            throw new Error("Could not extract readable content from file.");
          }
        } else if (!useAi) {
          resultSyllabus = createStarterSyllabus(title);
        } else {
          throw new Error(
            "Please select or drop a syllabus file first to format with AI.",
          );
        }
      } else if (!useAi) {
        resultSyllabus = rawText.trim()
          ? parseRawTextToSyllabus(rawText.trim(), title)
          : createStarterSyllabus(title);
      } else {
        if (!rawText.trim()) {
          throw new Error("Please paste syllabus text to format with AI.");
        }
        setStatusMessage("AI is structuring syllabus topics...");
        resultSyllabus = await formatSyllabusWithAI(
          {
            text: rawText.trim(),
            preferredTitle: title,
            coreOnly: coreSyllabusOnly,
            nonVerbatim: !verbatimMode,
          },
          getAIConfig(),
        );
      }

      if (resultSyllabus) {
        await openSyllabusInEditor(resultSyllabus, {
          notes: archiveNotes,
          assets: archiveAssets,
        });
      }
    } catch (err: any) {
      setErrorMessage(
        err.message || "An unexpected error occurred while parsing syllabus.",
      );
    } finally {
      setIsFormatting(false);
      setStatusMessage("");
    }
  };

  // Header actions slot: Theme Toggle + API Key button
  const headerActions = (
    <div className="flex items-center gap-2.5">
      <ThemeToggle />
      <button
        type="button"
        onClick={() => setIsApiKeyModalOpen(true)}
        className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-normal transition-all cursor-pointer font-manrope ${
          apiKey
            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500 hover:bg-emerald-500/20"
            : "bg-card border-border text-foreground-subtle hover:border-border shadow-2xs hover:bg-subtle"
        }`}
        title="Configure API Key"
      >
        <Key className="w-3.5 h-3.5 text-foreground-subtle" />
        <span>{apiKey ? "API Key Configured" : "Configure API Key"}</span>
      </button>
    </div>
  );

  return (
    <main className="min-h-screen lg:h-screen w-full bg-background flex flex-col overflow-y-auto lg:overflow-hidden font-manrope">
      {/* Unified Window Header */}
      <AppHeader actions={headerActions} />

      {/* Main Content Layout: Split Panes (Import & Recents) */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 md:gap-6 px-4 sm:px-6 md:px-8 py-4 sm:py-5 min-h-0 lg:overflow-hidden">
        {/* Left Column: Import New Syllabus */}
        <div className="lg:col-span-5 xl:col-span-5 bg-card rounded-2xl md:rounded-[26px] border border-border shadow-2xs flex flex-col overflow-hidden min-h-0">
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 flex flex-col justify-between min-h-0">
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-light text-foreground tracking-tight">
                    Add New Syllabus
                  </h2>
                </div>
              </div>

            {/* Unified Ingestion Area: Vertical Mode Dock (Left) + Dropzone / Text Area (Right) */}
            <div className="flex items-center gap-2.5 sm:gap-3.5 lg:gap-4 xl:gap-5">
              {/* Left Dock: Pill Selector & Copy Prompt */}
              <div className="flex flex-col items-start gap-1.5 sm:gap-2 lg:gap-2.5 shrink-0 select-none">
                <div className="w-12 xl:w-13 rounded-full bg-subtle border border-border/80 p-1 sm:p-1.5 flex flex-col items-center gap-1.5 lg:gap-2 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("text");
                      setErrorMessage(null);
                    }}
                    title="Paste syllabus text or JSON"
                    className={`w-9.5 h-9.5 xl:w-10 xl:h-10 rounded-full flex flex-col items-center justify-center transition-all cursor-pointer select-none ${
                      activeTab === "text"
                        ? "bg-card text-foreground shadow-2xs font-semibold"
                        : "text-muted-foreground hover:text-foreground font-medium"
                    }`}
                  >
                    <span className="text-[9.5px] xl:text-[10.5px] leading-[11.5px] xl:leading-[13px] text-center tracking-tight">
                      Paste
                      <br />
                      Text
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (activeTab === "file") {
                        void triggerFilePicker();
                      } else {
                        setActiveTab("file");
                        setErrorMessage(null);
                      }
                    }}
                    title="Upload syllabus file"
                    className={`w-9.5 h-9.5 xl:w-10 xl:h-10 rounded-full flex items-center justify-center transition-all cursor-pointer select-none ${
                      activeTab === "file"
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Upload className="w-4.5 h-4.5 xl:w-5 xl:h-5" />
                  </button>
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyTreePrompt}
                    title="Copy prompt to attach syllabus and generate tree JSON in ChatGPT, Claude, Gemini, etc."
                    className="w-12 xl:w-13 py-1.5 lg:py-2 min-h-[38px] xl:min-h-[44px] bg-subtle hover:bg-card border border-border/80 rounded-xl lg:rounded-2xl flex flex-col items-center justify-center transition-all cursor-pointer group shadow-2xs"
                  >
                    {hasCopiedTreePrompt ? (
                      <Check className="w-4.5 h-4.5 xl:w-5 xl:h-5 text-emerald-500" />
                    ) : (
                      <span className="text-[9px] xl:text-[10px] font-semibold leading-[11.5px] xl:leading-[13px] text-center text-muted-foreground group-hover:text-foreground tracking-tight select-none">
                        Copy
                        <br />
                        Prompt
                      </span>
                    )}
                  </button>
                  <TooltipBubble
                    align="left"
                    content="Copies an AI prompt to clipboard. Paste it into ChatGPT, Claude, or Gemini alongside your syllabus file to generate Theseus-compatible JSON."
                  />
                </div>
              </div>

              {/* Upload Drop Zone or Text Area */}
              {activeTab === "file" ? (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx,.txt,.theseus,.json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void handleSelectedFile(file);
                    }}
                    className="hidden"
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => void triggerFilePicker()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void triggerFilePicker();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setDragOver(false);
                      const item = e.dataTransfer.items?.[0];
                      const fallbackFile = e.dataTransfer.files[0];
                      let droppedFile: File | null = fallbackFile ?? null;
                      let droppedHandle: FileSystemFileHandle | undefined;
                      if (
                        item &&
                        typeof (item as any).getAsFileSystemHandle === "function"
                      ) {
                        try {
                          const handle = await (
                            item as any
                          ).getAsFileSystemHandle();
                          if (handle?.kind === "file") {
                            droppedHandle = handle as FileSystemFileHandle;
                            if (!droppedFile) {
                              droppedFile = await droppedHandle.getFile();
                            }
                          }
                        } catch {}
                      }
                      if (droppedFile) {
                        void handleSelectedFile(droppedFile, droppedHandle);
                      }
                    }}
                    className={`flex-1 min-w-0 flex flex-col items-center justify-center p-6 sm:p-7 lg:p-8 xl:p-10 min-h-[150px] lg:min-h-[230px] xl:min-h-[260px] border-2 border-dashed rounded-2xl cursor-pointer transition-all ${
                      dragOver
                        ? "border-accent bg-accent-subtle"
                        : uploadedFile
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-border hover:border-border-subtle bg-subtle"
                    }`}
                  >
                    <div className="w-12 h-12 lg:w-14 lg:h-14 xl:w-16 xl:h-16 rounded-full bg-card shadow-2xs flex items-center justify-center text-foreground-subtle mb-3 lg:mb-4 border border-border">
                      {uploadedFile ? (
                        <FileText className="w-5 h-5 lg:w-6 lg:h-6 xl:w-7 xl:h-7 text-emerald-500" />
                      ) : (
                        <Upload className="w-5 h-5 lg:w-6 lg:h-6 xl:w-7 xl:h-7 text-foreground-subtle" />
                      )}
                    </div>
                    <span className="text-[10px] lg:text-xs text-muted-foreground mt-1 lg:mt-1.5 text-center max-w-[300px] lg:max-w-[380px]">
                      {uploadedFile
                        ? uploadedFile.name
                        : "Supports PDF, Word (.docx), TXT, or .theseus (paste JSON anywhere to open)"}
                    </span>
                  </div>
                </>
              ) : (
                <div className="flex-1 min-w-0">
                  <textarea
                    rows={6}
                    value={rawText}
                    onChange={(e) => {
                      setRawText(e.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder="Paste unformatted syllabus text or generated JSON here (pasting JSON will automatically open it):&#10;&#10;UNIT I: Introduction to Machine Learning&#10;Types of Learning: Supervised, Unsupervised, Reinforcement&#10;Theory of Generalization: Generalization bound, VC Dimension&#10;Decision Trees, Neural Networks, Ensemble Learning"
                    className="w-full h-[150px] lg:h-[230px] xl:h-[260px] p-3.5 lg:p-4.5 bg-subtle border border-border rounded-2xl text-xs lg:text-sm font-mono text-foreground placeholder-muted-foreground outline-hidden focus:border-accent focus:bg-card resize-none transition-all leading-relaxed"
                  />
                </div>
              )}
            </div>

            {/* Options Slider Toggles */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 pt-1">
              <SliderToggle
                checked={coreSyllabusOnly}
                onChange={setCoreSyllabusOnly}
                label="Core Syllabus Only"
                tooltip="Excludes non-core sections like lab experiments, course outcomes, reference books, and grading schemes."
              />
              <SliderToggle
                checked={verbatimMode}
                onChange={setVerbatimMode}
                label="Verbatim mode"
                tooltip="Strictly preserves the original syllabus text without additions. Turn off to let the AI modify, add, or reorganize topics."
              />
            </div>

            {/* Error Message Notice */}
            {errorMessage && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-500 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p>{errorMessage}</p>
                  {!apiKey && (
                    <button
                      type="button"
                      onClick={() => setIsApiKeyModalOpen(true)}
                      className="text-xs font-medium text-red-500 underline cursor-pointer"
                    >
                      Configure your API key now
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Submit Action */}
          <div className="pt-4 mt-4 border-t border-border-subtle space-y-3 shrink-0">
            {/* Loading Progress Bar */}
            {isFormatting && (
              <div className="space-y-1.5 p-3 rounded-2xl bg-subtle border border-border animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs text-foreground-subtle">
                  <span className="font-medium truncate max-w-[200px]">
                    {elapsedSeconds > 18
                      ? "Finalizing syllabus topics..."
                      : elapsedSeconds > 8
                        ? "AI is structuring syllabus tree..."
                        : statusMessage || "Processing syllabus..."}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {elapsedSeconds}s
                  </span>
                </div>
                <div className="w-full bg-border/40 h-1.5 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-foreground rounded-full transition-all duration-300 ease-out"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isFormatting}
              onClick={() => handleImport(true)}
              className="w-full py-3 bg-primary hover:bg-primary-hover text-primary-foreground rounded-2xl text-xs font-medium tracking-tight shadow-xs flex items-center justify-center gap-2 transition-all cursor-pointer font-manrope disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isFormatting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-primary-foreground" />
                  <span>
                    {statusMessage || "Processing syllabus..."} (
                    {elapsedSeconds}s)
                  </span>
                </>
              ) : (
                <>
                  <span>Format & Open in Editor</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>

            {/* Offline editing button: always accessible even when API key is configured */}
            <button
              type="button"
              disabled={isFormatting}
              onClick={() => handleImport(false)}
              className="w-full py-2.5 bg-subtle hover:bg-card text-foreground-subtle rounded-2xl text-xs font-normal transition-all cursor-pointer font-manrope disabled:opacity-60"
            >
              Start editing offline (without AI)
            </button>
          </div>
        </div>
      </div>

        {/* Right Column: Recently Worked on Files */}
        <div className="lg:col-span-7 xl:col-span-7 bg-card rounded-2xl md:rounded-[26px] border border-border shadow-2xs p-5 sm:p-6 flex flex-col min-h-[300px] lg:min-h-0 overflow-hidden">
          <div className="flex items-center justify-between pb-4 border-b border-border-subtle">
            <div>
              <h2 className="text-xl font-light text-foreground tracking-tight">
                Recent Files
              </h2>
            </div>

            <div className="flex items-center gap-2.5">
              {lastDeletedSyllabus && (
                <button
                  type="button"
                  onClick={handleUndoDelete}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-accent hover:opacity-80 bg-accent-subtle border border-accent/30 rounded-lg transition-all cursor-pointer font-medium shadow-2xs animate-in fade-in zoom-in-95 duration-150 font-manrope"
                  title={`Undo remove "${lastDeletedSyllabus.syllabus.fileName}"`}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
              )}

              <span className="text-xs font-mono text-muted-foreground">
                {syllabi.length} files
              </span>
            </div>
          </div>

          {/* List of Recent Files */}
          <div className="flex-1 overflow-y-auto space-y-3 pt-4 pr-1">
            {syllabi.map((file) => (
              <RecentFileCard
                key={file.id}
                file={file}
                onOpen={handleOpenSyllabus}
                onDelete={handleDeleteSyllabus}
              />
            ))}

            {syllabi.length === 0 && (
              <div className="h-64 flex flex-col items-center justify-center text-center p-6 text-muted-foreground">
                <BookOpen className="w-10 h-10 mb-2 stroke-1 text-muted-foreground opacity-60" />
                <p className="text-sm">No recent files yet</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reusable API Key Modal */}
      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
        onKeyUpdated={(key) => setApiKey(key)}
      />

      {/* Fullscreen loading overlay with shadow layering when opening or pasting syllabus */}
      {isOpeningSyllabus && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs transition-opacity animate-in fade-in duration-150">
          <div className="flex flex-col items-center justify-center p-8 bg-card/95 rounded-3xl shadow-2xl border border-border ring-1 ring-border">
            <Loader2 className="w-12 h-12 animate-spin text-foreground" />
          </div>
        </div>
      )}

      {/* Toast notification for invalid JSON or .theseus file import/paste */}
      {toastMessage && (
        <Toast
          message={toastMessage}
          onClose={() => setToastMessage(null)}
        />
      )}
    </main>
  );
}
