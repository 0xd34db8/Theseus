export type TopicStatus = "done" | "partial" | "barely" | "out_of_scope" | "untouched";

export interface NoteComment {
  id: string;
  author: string;
  timestamp: string;
  content: string;
  imageUrl?: string;
}

export interface AnchoredComment {
  id: string;
  targetType: string;
  anchorText: string;
  anchorSrc?: string;
  occurrence?: number;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface TopicNote {
  id: string;
  title: string;
  content: string;
  imageUrl?: string;
  subComments?: NoteComment[];
  anchoredComments?: AnchoredComment[];
  updatedAt: string;
}

export interface SyllabusItem {
  id: string;
  title: string;
  status: TopicStatus;
  hasNote: boolean;
  note?: TopicNote;
  isExpanded?: boolean;
  children?: SyllabusItem[];
}

export interface SyllabusData {
  id: string;
  fileName: string;
  lastModified: string;
  updatedAt?: number;
  items: SyllabusItem[];
  isDraft?: boolean;
}

export interface StoredNoteRecord {
  syllabusId: string;
  topicId: string;
  note: TopicNote;
}

export interface StoredAssetRecord {
  syllabusId: string;
  assetId: string;
  blob: Blob;
  mimeType: string;
  size: number;
  createdAt: number;
}

export interface DeletedSyllabusSnapshot {
  syllabus: SyllabusData;
  notes: StoredNoteRecord[];
  assets: StoredAssetRecord[];
}
