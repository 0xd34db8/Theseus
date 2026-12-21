"use client";

import React, { useState, useEffect, useRef } from "react";
import { SyllabusItem, TopicStatus } from "@/types/syllabus";
import { NoteIcon } from "@/components/ui/NoteIcon";
import {
  MoreHorizontal,
  Plus,
  Check,
  X,
  CornerDownRight,
  Braces,
  Undo2,
  Redo2,
  Search,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import {
  isDescendantOf,
  moveItemInTree,
  moveItemByOffset,
  type TreeDropPosition,
} from "@/lib/syllabusUtils";
import { TreeContextMenu } from "./TreeContextMenu";
import { JsonTreeEditor } from "./JsonTreeEditor";

interface SyllabusTreeProps {
  items: SyllabusItem[];
  selectedTopicId: string | null;
  onSelectTopic: (topic: SyllabusItem) => void;
  onToggleExpand: (itemId: string) => void;
  onUpdateStatus: (itemId: string, status: TopicStatus) => void;
  onDeleteTopic?: (itemId: string) => void;
  onAddTopic?: (parentId: string | null, title: string) => void;
  onRenameTopic?: (itemId: string, newTitle: string) => void;
  onToggleNote?: (itemId: string) => void;
  onUpdateItems?: (items: SyllabusItem[]) => void;
  onUpdateTitle?: (title: string) => void;
  courseTitle?: string;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  searchPlaceholder?: string;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

export const SyllabusTree: React.FC<SyllabusTreeProps> = ({
  items,
  selectedTopicId,
  onSelectTopic,
  onToggleExpand,
  onUpdateStatus,
  onDeleteTopic,
  onAddTopic,
  onRenameTopic,
  onToggleNote,
  onUpdateItems,
  onUpdateTitle,
  courseTitle,
  searchQuery,
  onSearchChange,
  searchPlaceholder = "Search topics...",
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}) => {
  const [internalSearchQuery, setInternalSearchQuery] = useState("");

  const activeSearchQuery =
    searchQuery !== undefined ? searchQuery : internalSearchQuery;

  const handleSearchChange = (query: string) => {
    setInternalSearchQuery(query);
    onSearchChange?.(query);
  };

  const [isJsonMode, setIsJsonMode] = useState(false);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [contextMenuPosition, setContextMenuPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [addingSubtopicToId, setAddingSubtopicToId] = useState<string | null>(
    null,
  );
  const [subtopicInput, setSubtopicInput] = useState("");
  const [isAddingRoot, setIsAddingRoot] = useState(false);
  const [rootInput, setRootInput] = useState("");
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [editingTopicTitle, setEditingTopicTitle] = useState("");
  const [draggedTopicId, setDraggedTopicId] = useState<string | null>(null);
  const draggedTopicIdRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    targetId: string;
    position: TreeDropPosition;
  } | null>(null);

  const isFiltering = Boolean(activeSearchQuery && activeSearchQuery.trim());
  const canReorder = Boolean(onUpdateItems) && !isFiltering;

  const clearDragState = () => {
    draggedTopicIdRef.current = null;
    setDraggedTopicId(null);
    setDropTarget(null);
  };

  const handleMoveByOffset = (itemId: string, direction: -1 | 1) => {
    if (!onUpdateItems || isFiltering) return;
    const next = moveItemByOffset(items, itemId, direction);
    if (next !== items) {
      onUpdateItems(next);
    }
  };

  const getDropPosition = (
    e: React.DragEvent<HTMLDivElement>,
  ): TreeDropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(rect.height, 1);
    if (relY < 0.28) return "before";
    if (relY > 0.72) return "after";
    return "inside";
  };

  const getMenuPosition = (x: number, y: number) => {
    const menuWidth = 180;
    const menuHeight = 280;
    const padding = 8;

    const viewportWidth =
      typeof window !== "undefined" ? window.innerWidth : 1000;
    const viewportHeight =
      typeof window !== "undefined" ? window.innerHeight : 800;

    let left = x;
    let top = y;

    if (left + menuWidth > viewportWidth - padding) {
      left = Math.max(padding, viewportWidth - menuWidth - padding);
    }

    if (top + menuHeight > viewportHeight - padding) {
      top = Math.max(padding, viewportHeight - menuHeight - padding);
    }

    return { x: left, y: top };
  };

  useEffect(() => {
    if (!activeMenuId) return;

    const handleGlobalPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-tree-context-menu]")) {
        return;
      }
      setActiveMenuId(null);
      setContextMenuPosition(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveMenuId(null);
        setContextMenuPosition(null);
      }
    };

    const handleClose = () => {
      setActiveMenuId(null);
      setContextMenuPosition(null);
    };

    window.addEventListener("pointerdown", handleGlobalPointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("wheel", handleClose, { passive: true });
    window.addEventListener("resize", handleClose);

    return () => {
      window.removeEventListener("pointerdown", handleGlobalPointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("wheel", handleClose);
      window.removeEventListener("resize", handleClose);
    };
  }, [activeMenuId]);

  const handleCreateSubtopic = (parentId: string) => {
    if (subtopicInput.trim() && onAddTopic) {
      onAddTopic(parentId, subtopicInput.trim());
    }
    setSubtopicInput("");
    setAddingSubtopicToId(null);
  };

  const handleCreateRootTopic = () => {
    if (rootInput.trim() && onAddTopic) {
      onAddTopic(null, rootInput.trim());
    }
    setRootInput("");
    setIsAddingRoot(false);
  };

  const handleSaveRename = (itemId: string) => {
    const trimmed = editingTopicTitle.trim();
    if (trimmed && onRenameTopic) {
      onRenameTopic(itemId, trimmed);
    }
    setEditingTopicId(null);
  };

  // Status pill styling resolver when selected vs unselected
  const getTopicPillStyles = (status: TopicStatus, isSelected: boolean) => {
    if (isSelected) {
      switch (status) {
        case "done":
          return "bg-status-done-bg text-status-done-fg border border-status-done-border font-medium px-2.5 py-0.5 rounded-full shadow-2xs";
        case "partial":
          return "bg-status-partial-bg text-status-partial-fg border border-status-partial-border font-medium px-2.5 py-0.5 rounded-full shadow-2xs";
        case "barely":
          return "bg-status-barely-bg text-status-barely-fg border border-status-barely-border font-medium px-2.5 py-0.5 rounded-full shadow-2xs";
        case "out_of_scope":
          return "bg-status-oos-bg text-status-oos-fg border border-status-oos-border font-medium px-2.5 py-0.5 rounded-full line-through decoration-status-oos-fg/60";
        case "untouched":
        default:
          return "bg-status-untouched-bg text-status-untouched-fg border border-status-untouched-border font-medium px-2.5 py-0.5 rounded-full shadow-2xs";
      }
    }

    switch (status) {
      case "done":
        return "text-status-done-fg hover:bg-status-done-bg rounded-sm px-1.5 py-0.5";
      case "partial":
        return "text-status-partial-fg hover:bg-status-partial-bg rounded-sm px-1.5 py-0.5";
      case "barely":
        return "text-status-barely-fg hover:bg-status-barely-bg rounded-sm px-1.5 py-0.5";
      case "out_of_scope":
        return "text-status-oos-fg line-through decoration-status-oos-fg/60 opacity-80 hover:bg-status-oos-bg rounded-sm px-1.5 py-0.5";
      case "untouched":
      default:
        return "text-foreground hover:bg-subtle rounded-sm px-1.5 py-0.5";
    }
  };

  const itemMatchesQuery = (item: SyllabusItem, query: string): boolean => {
    if (!query || !query.trim()) return true;
    const q = query.trim().toLowerCase();
    if (item.title.toLowerCase().includes(q)) return true;
    if (item.children && item.children.length > 0) {
      return item.children.some((child) => itemMatchesQuery(child, query));
    }
    return false;
  };

  const renderTreeItem = (
    item: SyllabusItem,
    level: number = 0,
    index: number = 0,
    siblingCount: number = items.length,
  ) => {
    const hasChildren = Boolean(item.children && item.children.length > 0);
    const isSelected = item.id === selectedTopicId;
    const isExpanded = activeSearchQuery && activeSearchQuery.trim()
      ? true
      : (item.isExpanded ?? false);

    // Filter by tree search query if present
    const matchesSearch = itemMatchesQuery(item, activeSearchQuery);
    if (!matchesSearch) return null;

    const isDragging = draggedTopicId === item.id;
    const isDropBefore =
      dropTarget?.targetId === item.id && dropTarget.position === "before";
    const isDropAfter =
      dropTarget?.targetId === item.id && dropTarget.position === "after";
    const isDropInside =
      dropTarget?.targetId === item.id && dropTarget.position === "inside";
    const isRowDraggable =
      canReorder && editingTopicId !== item.id && addingSubtopicToId !== item.id;

    return (
      <div
        key={item.id}
        className={`relative select-none transition-opacity ${
          isDragging ? "opacity-40" : ""
        }`}
      >
        <div
          draggable={isRowDraggable}
          onDragStart={(e) => {
            if (!isRowDraggable) {
              e.preventDefault();
              return;
            }
            if ((e.target as HTMLElement | null)?.closest("input, button")) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("application/x-theseus-topic-id", item.id);
            e.dataTransfer.setData("text/plain", item.id);
            draggedTopicIdRef.current = item.id;
            setDraggedTopicId(item.id);
            setActiveMenuId(null);
            setContextMenuPosition(null);
          }}
          onDragOver={(e) => {
            if (!canReorder) return;
            const sourceId = draggedTopicIdRef.current;
            if (
              !sourceId ||
              sourceId === item.id ||
              isDescendantOf(items, sourceId, item.id)
            ) {
              if (dropTarget?.targetId === item.id) {
                setDropTarget(null);
              }
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            const nextPos = getDropPosition(e);
            if (
              dropTarget?.targetId !== item.id ||
              dropTarget.position !== nextPos
            ) {
              setDropTarget({ targetId: item.id, position: nextPos });
            }
          }}
          onDrop={(e) => {
            if (!canReorder) return;
            e.preventDefault();
            e.stopPropagation();
            const sourceId =
              draggedTopicIdRef.current ||
              e.dataTransfer.getData("application/x-theseus-topic-id");
            const position =
              dropTarget?.targetId === item.id
                ? dropTarget.position
                : getDropPosition(e);
            if (sourceId && onUpdateItems) {
              const next = moveItemInTree(items, sourceId, item.id, position);
              if (next !== items) {
                onUpdateItems(next);
              }
            }
            clearDragState();
          }}
          onDragEnd={() => {
            clearDragState();
          }}
          className={`relative flex items-center py-1 text-xs transition-colors rounded-lg group/row ${
            level === 0 ? "mt-1 font-medium" : "my-0.5"
          } ${isDropInside ? "bg-accent/10 ring-1 ring-inset ring-accent/50" : ""}`}
          style={{ paddingLeft: `${Math.max(level * 14, 2)}px` }}
          onContextMenu={(e) => {
            if (editingTopicId === item.id) return;
            e.preventDefault();
            e.stopPropagation();
            onSelectTopic(item);
            setContextMenuPosition(getMenuPosition(e.clientX, e.clientY));
            setActiveMenuId(item.id);
          }}
        >
          {isDropBefore && (
            <div className="pointer-events-none absolute left-1 right-1 -top-px h-0.5 rounded-full bg-accent z-20" />
          )}
          {isDropAfter && (
            <div className="pointer-events-none absolute left-1 right-1 -bottom-px h-0.5 rounded-full bg-accent z-20" />
          )}

          {/* Stacked ^ / v reorder buttons squeezed into existing left indent space */}
          {canReorder && editingTopicId !== item.id && (
            <div
              className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center justify-center w-3.5 opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity z-10"
              style={{
                left: `${
                  level === 0
                    ? hasChildren
                      ? -14
                      : 2
                    : hasChildren
                      ? (level - 1) * 14
                      : level * 14 - 4
                }px`,
              }}
            >
              <button
                type="button"
                disabled={index === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  handleMoveByOffset(item.id, -1);
                }}
                className="w-3.5 h-2.5 flex items-center justify-center rounded-xs hover:bg-subtle text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer"
                title="Move up"
                aria-label="Move topic up"
              >
                <ChevronUp className="w-3 h-3 shrink-0" />
              </button>
              <button
                type="button"
                disabled={index === siblingCount - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  handleMoveByOffset(item.id, 1);
                }}
                className="w-3.5 h-2.5 flex items-center justify-center rounded-xs hover:bg-subtle text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer"
                title="Move down"
                aria-label="Move topic down"
              >
                <ChevronDown className="w-3 h-3 shrink-0" />
              </button>
            </div>
          )}

          {/* Collapse/Expand Toggle or Spacer */}
          {hasChildren ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(item.id);
              }}
              className="mr-1.5 w-3.5 h-3.5 flex items-center justify-center text-foreground-subtle hover:text-foreground transition-transform cursor-pointer shrink-0"
            >
              {isExpanded ? (
                <span className="text-[9px] leading-none">▼</span>
              ) : (
                <span className="text-[9px] leading-none">▶</span>
              )}
            </button>
          ) : (
            <div className="w-3.5 mr-1.5 shrink-0" />
          )}

          {/* Topic Title Badge / Label */}
          <div
            onClick={() => onSelectTopic(item)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (onRenameTopic) {
                setEditingTopicId(item.id);
                setEditingTopicTitle(item.title);
              }
            }}
            className={`cursor-pointer inline-flex items-center gap-1.5 min-w-0 transition-all ${getTopicPillStyles(
              item.status,
              isSelected,
            )}`}
          >
            {editingTopicId === item.id ? (
              <input
                type="text"
                autoFocus
                value={editingTopicTitle}
                onChange={(e) => setEditingTopicTitle(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSaveRename(item.id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingTopicId(null);
                  }
                }}
                onBlur={() => handleSaveRename(item.id)}
                className="px-1.5 py-0.5 text-xs bg-card text-foreground border border-border rounded-sm outline-hidden focus:ring-1 focus:ring-accent font-manrope min-w-[120px]"
              />
            ) : (
              <span className="leading-relaxed tracking-tight truncate">
                {item.title}
              </span>
            )}

            {/* Note Icon strictly displayed beside topics with a note */}
            {item.hasNote && (
              <NoteIcon className="w-3.5 h-3.5 ml-0.5 shrink-0" />
            )}
          </div>

          {/* Action buttons (row hover) */}
          <div className="ml-auto opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 pr-1 shrink-0">
            {onAddTopic && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setAddingSubtopicToId(item.id);
                  setSubtopicInput("");
                }}
                className="w-5 h-5 flex items-center justify-center rounded-sm hover:bg-subtle text-muted-foreground hover:text-foreground cursor-pointer"
                title="Add Subtopic"
              >
                <Plus className="w-3 h-3" />
              </button>
            )}

            <button
              onClick={(e) => {
                e.stopPropagation();
                if (activeMenuId === item.id) {
                  setActiveMenuId(null);
                  setContextMenuPosition(null);
                } else {
                  setActiveMenuId(item.id);
                  setContextMenuPosition(null);
                }
              }}
              className="w-5 h-5 flex items-center justify-center rounded-sm hover:bg-subtle text-muted-foreground hover:text-foreground cursor-pointer"
              title="Options"
            >
              <MoreHorizontal className="w-3 h-3" />
            </button>
          </div>

          {/* Context Popover Menu */}
          {activeMenuId === item.id && (
            <TreeContextMenu
              item={item}
              position={contextMenuPosition}
              onUpdateStatus={onUpdateStatus}
              onToggleNote={onToggleNote}
              onStartAddSubtopic={(parentId) => {
                setAddingSubtopicToId(parentId);
                setSubtopicInput("");
              }}
              onStartRename={(id, title) => {
                setEditingTopicId(id);
                setEditingTopicTitle(title);
              }}
              onDeleteTopic={onDeleteTopic}
              onClose={() => {
                setActiveMenuId(null);
                setContextMenuPosition(null);
              }}
            />
          )}
        </div>

        {/* Inline Add Subtopic Input */}
        {addingSubtopicToId === item.id && (
          <div
            className="flex items-center gap-1.5 py-1 pr-2"
            style={{ paddingLeft: `${Math.max((level + 1) * 14 + 4, 18)}px` }}
          >
            <CornerDownRight className="w-3 h-3 text-muted-foreground shrink-0" />
            <input
              type="text"
              autoFocus
              value={subtopicInput}
              onChange={(e) => setSubtopicInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateSubtopic(item.id);
                if (e.key === "Escape") setAddingSubtopicToId(null);
              }}
              placeholder="New subtopic title..."
              className="flex-1 px-2 py-0.5 text-xs bg-card text-foreground border border-border rounded-sm outline-hidden focus:border-accent font-manrope"
            />
            <button
              onClick={() => handleCreateSubtopic(item.id)}
              className="p-1 text-emerald-600 hover:bg-emerald-500/10 rounded-sm cursor-pointer"
              title="Add"
            >
              <Check className="w-3 h-3" />
            </button>
            <button
              onClick={() => setAddingSubtopicToId(null)}
              className="p-1 text-muted-foreground hover:bg-subtle rounded-sm cursor-pointer"
              title="Cancel"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Child items with tree guide line */}
        {hasChildren && isExpanded && (
          <div className="relative pl-3">
            {/* Tree guide vertical line */}
            <div
              className="absolute top-0 bottom-1 w-px bg-border"
              style={{ left: `${Math.max(level * 14 + 11, 10)}px` }}
            />
            <div className="space-y-0.5">
              {item.children!.map((child, cIdx) =>
                renderTreeItem(child, level + 1, cIdx, item.children!.length),
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleToggleJsonMode = () => {
    setIsJsonMode((prev) => !prev);
  };

  return (
    <div
      className="h-full flex flex-col select-none font-manrope overflow-hidden"
      onClick={() => {
        setActiveMenuId(null);
        setContextMenuPosition(null);
      }}
    >
      {isJsonMode ? (
        <JsonTreeEditor
          items={items}
          courseTitle={courseTitle}
          onUpdateItems={onUpdateItems}
          onUpdateTitle={onUpdateTitle}
          onClose={handleToggleJsonMode}
          searchQuery={activeSearchQuery}
          onSearchChange={handleSearchChange}
          searchPlaceholder={searchPlaceholder}
        />
      ) : (
        <div className="h-full flex flex-col p-4 overflow-y-auto select-none font-manrope">
          <div
            className="flex-1 space-y-1 pb-10"
            onDragOver={(e) => {
              if (!canReorder || items.length === 0) return;
              const sourceId = draggedTopicIdRef.current;
              const lastRoot = items[items.length - 1];
              if (
                !sourceId ||
                sourceId === lastRoot.id ||
                isDescendantOf(items, sourceId, lastRoot.id)
              ) {
                return;
              }
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (
                dropTarget?.targetId !== lastRoot.id ||
                dropTarget.position !== "after"
              ) {
                setDropTarget({ targetId: lastRoot.id, position: "after" });
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropTarget(null);
              }
            }}
            onDrop={(e) => {
              if (!canReorder || items.length === 0) return;
              e.preventDefault();
              const sourceId =
                draggedTopicIdRef.current ||
                e.dataTransfer.getData("application/x-theseus-topic-id");
              const lastRoot = items[items.length - 1];
              if (sourceId && onUpdateItems) {
                const next = moveItemInTree(
                  items,
                  sourceId,
                  lastRoot.id,
                  "after",
                );
                if (next !== items) {
                  onUpdateItems(next);
                }
              }
              clearDragState();
            }}
          >
            {/* Top row with permanent left-aligned search bar and right-aligned actions */}
            <div className="flex items-center justify-between gap-2 -mt-1 -mr-1 mb-2.5">
              {/* Permanent Search Bar aligned to the left */}
              <div className="relative flex-1 max-w-[210px] flex items-center">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground pointer-events-none" />
                <input
                  data-tree-search-input="true"
                  type="text"
                  value={activeSearchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSearchChange("");
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="w-full pl-7 pr-6 py-1 text-xs bg-subtle/80 border border-border rounded-full outline-hidden focus:border-accent font-manrope text-foreground placeholder-muted-foreground transition-all shadow-2xs"
                />
                {activeSearchQuery && (
                  <button
                    type="button"
                    onClick={() => handleSearchChange("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground rounded-full hover:bg-subtle cursor-pointer transition-colors"
                    title="Clear search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Action buttons on the right: Undo, Redo, JSON */}
              <div className="flex items-center gap-1 shrink-0">
                {onUndo && (
                  <button
                    type="button"
                    onClick={onUndo}
                    disabled={!canUndo}
                    className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle disabled:opacity-25 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer"
                    title="Undo tree change (Ctrl+Z)"
                    aria-label="Undo tree change"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {onRedo && (
                  <button
                    type="button"
                    onClick={onRedo}
                    disabled={!canRedo}
                    className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle disabled:opacity-25 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer"
                    title="Redo tree change (Ctrl+Y)"
                    aria-label="Redo tree change"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleToggleJsonMode}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
                  title="Edit tree as JSON"
                  aria-label="Edit tree as JSON"
                >
                  <Braces className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Empty state when tree search has no matches */}
            {activeSearchQuery &&
              activeSearchQuery.trim() &&
              items.every((it) => !itemMatchesQuery(it, activeSearchQuery)) && (
                <div className="py-6 text-center text-xs text-muted-foreground space-y-1.5">
                  <p>No topics match &ldquo;{activeSearchQuery}&rdquo;</p>
                  <button
                    type="button"
                    onClick={() => handleSearchChange("")}
                    className="text-accent hover:underline text-xs cursor-pointer"
                  >
                    Clear search
                  </button>
                </div>
              )}

            {items.map((item, idx) =>
              renderTreeItem(item, 0, idx, items.length),
            )}

            {/* Inline Add Root Topic */}
            {isAddingRoot && (
              <div className="flex items-center gap-1.5 py-1.5 px-1 mt-3">
                <input
                  type="text"
                  autoFocus
                  value={rootInput}
                  onChange={(e) => setRootInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateRootTopic();
                    if (e.key === "Escape") setIsAddingRoot(false);
                  }}
                  placeholder="New module or unit title..."
                  className="flex-1 px-2.5 py-1 text-xs bg-card text-foreground border border-border rounded-lg outline-hidden focus:border-accent font-manrope"
                />
                <button
                  onClick={handleCreateRootTopic}
                  className="p-1 text-emerald-600 hover:bg-emerald-500/10 rounded-sm cursor-pointer"
                  title="Add"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setIsAddingRoot(false)}
                  className="p-1 text-muted-foreground hover:bg-subtle rounded-sm cursor-pointer"
                  title="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Add Topic Root Button */}
          {onAddTopic && !isAddingRoot && (
            <div className="pt-4 mt-6 border-t border-border-subtle">
              <button
                onClick={() => {
                  setIsAddingRoot(true);
                  setRootInput("");
                }}
                className="w-full py-2 px-3 border border-dashed border-border hover:border-border hover:bg-subtle text-foreground-subtle rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Add Topic</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
