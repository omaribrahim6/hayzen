import { afterEach, expect, it, vi } from "vitest";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { importLocalMaterial, prefetchBrightspacePdfs } from "./service.js";
import { proposedSyllabusFixture } from "./syllabus.test-support.js";
import { proposeSyllabusFromMaterial } from "./syllabus-ingestion.js";
import { extractSyllabusDraft, isOutlineCandidate } from "./syllabus-draft.js";
import {
  CourseSyllabusSchema,
  type CourseId,
  type CourseMaterial,
  type MaterialId,
} from "@hayzen/contracts";

afterEach(cleanupTempDirs);
const courseId = "crs_toy_outline" as CourseId;
const date = "2026-12-17T19:00:00.000Z";
const course = {
  id: courseId,
  code: "ENGR 204",
  name: "Transport Systems",
  term: "Fall 2026",
  universityId: "carleton" as const,
  color: "denim" as const,
};
const lines = [
  [
    "Course outline",
    "Instructor: Dr. Example",
    "Office hours: Wednesdays, 14:00 to 15:00",
    "Lecture schedule: Tuesdays at 10:00",
  ],
  [
    "Grading scheme",
    "Midterm Exam: 40%",
    "Final Exam: 60%",
    "Total: 100%",
    "Late policy: Contact the instructor before the deadline.",
  ],
];
const pdf = proposedSyllabusFixture(lines);
const changes = async (store: SemesterStore) =>
  (await store.getSemester()).changes.filter((c) => c.field === "syllabus");
async function seed(store: SemesterStore, term = course.term) {
  await store.clearDemo();
  await store.applyBrightspaceSync({
    universityId: "carleton",
    courses: [{ ...course, term }],
    assessments: [],
    sources: [],
    proposedChanges: [],
    syncedAt: date,
  });
}
async function seedGrades(store: SemesterStore) {
  return Promise.all([
    store.createAssessment({ courseId, title: "Midterm Exam", kind: "Exam", weight: null }),
    store.createAssessment({ courseId, title: "Final Exam", kind: "Exam", weight: null }),
  ]);
}

it("automatically proposes one exact-page, assessment-linked review after a local PDF import, then approves only on request", async () => {
  const dataDir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir });
  try {
    await seed(store);
    const [midterm, final] = await seedGrades(store);
    // Even a generic filename works when the document's first physical page is clearly an outline.
    const data = {
      fileName: "week-zero.pdf",
      mimeType: "application/pdf",
      courseId,
      content: pdf.toString("base64"),
    };
    const material = await importLocalMaterial(dataDir, store, data);
    expect(material).toMatchObject({ pageCount: 2, pdfTextVersion: 1 });
    const [change] = await changes(store);
    expect(change).toMatchObject({
      status: "pending",
      field: "syllabus",
      proposedBy: "reconciler",
      oldValue: null,
    });
    const draft = CourseSyllabusSchema.parse(change!.newValue);
    expect(draft).toMatchObject({
      materialId: material.id,
      contentHash: material.sha256,
      sourceTerm: course.term,
      plan: {
        components: [
          { name: "Midterm Exam", weight: 40, items: [{ assessmentId: midterm.id }] },
          { name: "Final Exam", weight: 60, items: [{ assessmentId: final.id }] },
        ],
      },
    });
    expect(draft.facts).toContainEqual({
      topic: "Contact",
      page: 1,
      detail: "Instructor: Dr. Example",
    });
    expect(draft.facts).toContainEqual({
      topic: "Grade weight",
      page: 2,
      detail: "Final Exam: 60%",
    });
    expect(draft.facts).toContainEqual({
      topic: "Schedule",
      page: 1,
      detail: "Lecture schedule: Tuesdays at 10:00",
    });
    const extracted = await store.readMaterialPages(material.id, 1, 2);
    for (const f of draft.facts)
      expect(extracted.find((p) => p.pageNumber === f.page)?.textContent).toContain(f.detail);
    expect((await store.getSemester()).courses[0]?.syllabus).toBeUndefined();
    expect((await store.getSemester()).assessments.every((a) => a.weight === null)).toBe(true);
    await Promise.all([
      importLocalMaterial(dataDir, store, data),
      proposeSyllabusFromMaterial(store, material, extracted),
    ]);
    expect(await changes(store)).toHaveLength(1);
    await importLocalMaterial(dataDir, store, {
      courseId,
      fileName: "revised-course-outline.txt",
      mimeType: "text/plain",
      content: Buffer.from("Course outline\nInstructor: A different synthetic reviewer").toString(
        "base64",
      ),
    });
    expect(await changes(store)).toMatchObject([{ id: change!.id, status: "pending" }]);
    await store.approveChange(change!.id);
    expect((await store.getSemester()).courses[0]?.syllabus).toEqual(draft);
    expect((await store.getSemester()).assessments.every((a) => a.weight === null)).toBe(true);
    const complexRevision = await importLocalMaterial(dataDir, store, {
      courseId,
      fileName: "conditional-course-outline.txt",
      mimeType: "text/plain",
      content: Buffer.from(
        "Course outline\nLate policy: Submit a request.\nThe lowest quiz is dropped.",
      ).toString("base64"),
    });
    expect(complexRevision.downloadState).toBe("indexed");
    expect(await changes(store)).toHaveLength(1);
    expect((await store.getSemester()).courses[0]?.syllabus).toEqual(draft);
    await store.undoChange(change!.id);
    expect((await store.getSemester()).courses[0]?.syllabus).toBeUndefined();
    await importLocalMaterial(dataDir, store, data);
    expect(await changes(store)).toHaveLength(1);
  } finally {
    await store.close();
  }
});

it("prioritizes an outline discovered on the regular sync download path and never revives a dismissed revision", async () => {
  const dataDir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir });
  const pending: CourseMaterial = {
    id: "mat_bs_12_41" as MaterialId,
    courseId,
    sourceKind: "brightspace_content",
    fileName: "course-outline.txt",
    title: "Course outline",
    mimeType: "text/plain",
    modulePath: "Getting started",
    pageCount: 0,
    byteSize: 0,
    remoteOrgUnitId: "12",
    remoteTopicId: "41",
    downloadState: "metadata",
    createdAt: date,
    updatedAt: date,
  };
  const fetchBinary = vi.fn(async () => ({
    status: 200,
    bytes: Buffer.from(lines.flat().join("\n")),
    contentType: "text/plain",
    redirectedToSso: false,
  }));
  const bridge = { fetchBinary } as unknown as BrightspaceBridge;
  try {
    await seed(store);
    await seedGrades(store);
    await store.applyBrightspaceSync({
      universityId: "carleton",
      courses: [course],
      assessments: [],
      sources: [],
      materials: [pending],
      proposedChanges: [],
      syncedAt: date,
    });
    expect((await changes(store)).length).toBe(0);
    expect(await prefetchBrightspacePdfs(dataDir, store, bridge, "carleton")).toBe(1);
    expect(fetchBinary).toHaveBeenCalledTimes(1);
    const [change] = await changes(store);
    expect(change).toMatchObject({
      status: "pending",
      newValue: { materialId: pending.id, plan: { components: [{ weight: 40 }, { weight: 60 }] } },
    });
    await store.dismissChange(change!.id);
    expect(await prefetchBrightspacePdfs(dataDir, store, bridge, "carleton")).toBe(0);
    expect(fetchBinary).toHaveBeenCalledTimes(1);
    expect(await changes(store)).toMatchObject([{ id: change!.id, status: "dismissed" }]);
  } finally {
    await store.close();
  }
});

it("keeps exact facts and withholds plans for complex, incomplete, duplicate or unlinked grade rows", async () => {
  const store = createSqliteSemesterStore({ dataDir: makeTempDir() });
  try {
    await seed(store);
    const assessments = await seedGrades(store);
    const markdown =
      "| Assessment | Weight |\n| --- | --- |\n| Midterm Exam | 40% |\n| Final Exam | 60% |";
    const source = [{ pageNumber: 1, textContent: markdown }];
    expect(extractSyllabusDraft(source, assessments).plan?.components).toHaveLength(2);
    const ambiguous = extractSyllabusDraft(
      [
        {
          pageNumber: 1,
          textContent:
            markdown +
            "\nThe lowest midterm score is dropped.\nAttendance policy: Notify the instructor before class.",
        },
      ],
      assessments,
    );
    expect(ambiguous).not.toHaveProperty("plan");
    expect(ambiguous.facts).toContainEqual({
      topic: "Policy",
      page: 1,
      detail: "Attendance policy: Notify the instructor before class.",
    });
    expect(
      extractSyllabusDraft(
        [{ pageNumber: 1, textContent: markdown.replace("60%", "55%") }],
        assessments,
      ),
    ).not.toHaveProperty("plan");
    expect(extractSyllabusDraft(source, assessments.slice(0, 1))).not.toHaveProperty("plan");
    expect(
      extractSyllabusDraft(source, [
        ...assessments,
        { ...assessments[0]!, id: "duplicate" as (typeof assessments)[0]["id"] },
      ]),
    ).not.toHaveProperty("plan");
    expect(
      isOutlineCandidate({ title: "Syllabus quiz", fileName: "syllabus-quiz.pdf" }, source),
    ).toBe(false);
  } finally {
    await store.close();
  }
});

it("won't apply an obsolete citation, move a proposal into a new term, or accept invented quotes", async () => {
  const dataDir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir });
  try {
    await seed(store);
    const data = {
      fileName: "course-outline.pdf",
      mimeType: "application/pdf",
      courseId,
      content: pdf.toString("base64"),
    };
    const material = await importLocalMaterial(dataDir, store, data);
    const [old] = await changes(store);
    expect(old?.status).toBe("pending");
    await seed(store, "Winter 2027");
    await expect(store.approveChange(old!.id)).rejects.toThrow(/current term/);
    // The same byte content can have one independent proposal in the next term.
    await proposeSyllabusFromMaterial(store, material);
    const all = await changes(store);
    const current = all.find(
      (c) => (c.newValue as { sourceTerm: string }).sourceTerm === "Winter 2027",
    );
    expect(current?.status).toBe("pending");
    expect(all).toHaveLength(2);
    const pages = await store.readMaterialPages(material.id, 1, 2);
    await store.upsertMaterial(
      material,
      pages.map((p) => ({
        ...p,
        textContent: p.textContent.replace("Dr. Example", "The instructor"),
      })),
    );
    await expect(store.approveChange(current!.id)).rejects.toThrow(/citations/);
    expect((await store.getSemester()).courses[0]?.syllabus).toBeUndefined();
  } finally {
    await store.close();
  }
});
