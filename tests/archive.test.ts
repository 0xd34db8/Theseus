import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTheseusArchiveBlob,
  importTheseusArchive,
} from "@/lib/archive";
import type {
  StoredAssetRecord,
  StoredNoteRecord,
  SyllabusData,
} from "@/types/syllabus";

test("archive export/import round-trips content, assets, subComments, and anchoredComments", async () => {
  const syllabusId = "syl-test-roundtrip";
  const assetId = "diagram-1.png";
  const assetBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const assetBlob = new Blob([assetBytes], { type: "image/png" });

  const syllabus: SyllabusData = {
    id: syllabusId,
    fileName: "Software Engineering",
    lastModified: "Dec 26, 2026",
    items: [
      {
        id: "topic-1",
        title: "TDD",
        status: "done",
        hasNote: true,
      },
    ],
  };

  const notes: StoredNoteRecord[] = [
    {
      syllabusId,
      topicId: "topic-1",
      note: {
        id: "note-topic-1",
        title: "TDD",
        content: `Red-Green-Refactor\n\n![Diagram](theseus-asset://${assetId})`,
        updatedAt: "Dec 26, 7:00 PM",
        subComments: [
          {
            id: "sub-1",
            author: "",
            timestamp: "Dec 26, 7:01 PM",
            content: `Sub-note with ![Asset](theseus-asset://${assetId})`,
          },
        ],
        anchoredComments: [
          {
            id: "cmt-text-1",
            targetType: "paragraph",
            anchorText: "Red-Green-Refactor",
            occurrence: 0,
            text: "Add example test case",
            createdAt: "Dec 26, 7:02 PM",
          },
          {
            id: "cmt-img-1",
            targetType: "image",
            anchorText: "Diagram",
            anchorSrc: `theseus-asset://${assetId}`,
            occurrence: 0,
            text: "Crop bottom margin",
            createdAt: "Dec 26, 7:03 PM",
            updatedAt: "Dec 26, 7:04 PM",
          },
        ],
      },
    },
  ];

  const assets: StoredAssetRecord[] = [
    {
      syllabusId,
      assetId,
      blob: assetBlob,
      mimeType: "image/png",
      size: assetBlob.size,
      createdAt: 1700000000000,
    },
  ];

  const archiveBlob = await buildTheseusArchiveBlob(syllabus, notes, assets);
  const archiveFile = new File([await archiveBlob.arrayBuffer()], "sample.theseus", {
    type: "application/zip",
  });

  const imported = await importTheseusArchive(archiveFile);

  assert.equal(imported.syllabus.id, syllabusId);
  assert.equal(imported.syllabus.fileName, "Software Engineering");
  assert.equal(imported.assets.length, 1);
  assert.equal(imported.assets[0].assetId, assetId);
  assert.equal(imported.notes.length, 1);

  const importedNote = imported.notes[0].note;
  assert.equal(
    importedNote.content,
    `Red-Green-Refactor\n\n![Diagram](theseus-asset://${assetId})`,
  );
  assert.equal(importedNote.subComments?.length, 1);
  assert.equal(
    importedNote.subComments?.[0].content,
    `Sub-note with ![Asset](theseus-asset://${assetId})`,
  );

  assert.equal(importedNote.anchoredComments?.length, 2);
  assert.deepEqual(importedNote.anchoredComments?.[0], {
    id: "cmt-text-1",
    targetType: "paragraph",
    anchorText: "Red-Green-Refactor",
    anchorSrc: undefined,
    occurrence: 0,
    text: "Add example test case",
    createdAt: "Dec 26, 7:02 PM",
  });
  assert.deepEqual(importedNote.anchoredComments?.[1], {
    id: "cmt-img-1",
    targetType: "image",
    anchorText: "Diagram",
    anchorSrc: `theseus-asset://${assetId}`,
    occurrence: 0,
    text: "Crop bottom margin",
    createdAt: "Dec 26, 7:03 PM",
    updatedAt: "Dec 26, 7:04 PM",
  });
});

test("archive packs an asset referenced solely by an anchoredComment anchorSrc", async () => {
  const syllabusId = "syl-only-comment-asset";
  const assetId = "orphan-ref.png";
  const assetBlob = new Blob([new Uint8Array([1, 2, 3, 4])], {
    type: "image/png",
  });

  const syllabus: SyllabusData = {
    id: syllabusId,
    fileName: "Assets Test",
    lastModified: "Dec 26, 2026",
    items: [{ id: "t1", title: "Topic", status: "untouched", hasNote: true }],
  };

  const notes: StoredNoteRecord[] = [
    {
      syllabusId,
      topicId: "t1",
      note: {
        id: "n1",
        title: "Topic",
        content: "Body without image",
        updatedAt: "Dec 26, 7:00 PM",
        anchoredComments: [
          {
            id: "c1",
            targetType: "image",
            anchorText: "Old image",
            anchorSrc: `theseus-asset://${assetId}`,
            text: "Remember this diagram",
            createdAt: "Dec 26, 7:05 PM",
          },
        ],
      },
    },
  ];

  const assets: StoredAssetRecord[] = [
    {
      syllabusId,
      assetId,
      blob: assetBlob,
      mimeType: "image/png",
      size: assetBlob.size,
      createdAt: 1700000000000,
    },
  ];

  const blob = await buildTheseusArchiveBlob(syllabus, notes, assets);
  const file = new File([await blob.arrayBuffer()], "asset.theseus", {
    type: "application/zip",
  });
  const imported = await importTheseusArchive(file);

  assert.equal(imported.assets.length, 1);
  assert.equal(imported.assets[0].assetId, assetId);
  assert.equal(
    imported.notes[0].note.anchoredComments?.[0].anchorSrc,
    `theseus-asset://${assetId}`,
  );
});
