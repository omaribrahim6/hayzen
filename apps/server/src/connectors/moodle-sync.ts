import {
  HayzenRpcError,
  type Assessment,
  type Course,
  type Source,
  type SyncProgressEvent,
  type UniversityId,
} from "@hayzen/contracts";
import { getLocalParts, getUniversity, type MoodleDriverConfig } from "@hayzen/core";
import { parseMoodleAssignments, parseMoodleCourses } from "@hayzen/core/moodle";
import type { ProposeChangeInput, SecretStore, SemesterStore } from "../interfaces.js";

const PAGE_SIZE = 20;
const MAX_COURSES = 50;
const MAX_PAGES = 8;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_COURSES_PER_REQUEST = 10;
const MOODLE_TOKEN_PREFIX = "moodle:service-token:";

type Query =
  | { readonly kind: "courses"; readonly offset: number; readonly limit: number }
  | { readonly kind: "assignments"; readonly courseIds: ReadonlyArray<string> };
type Transport = typeof fetch;

function tokenKey(universityId: UniversityId) {
  return MOODLE_TOKEN_PREFIX + universityId;
}

export async function clearMoodleCredentials(secrets: SecretStore): Promise<void> {
  try {
    await secrets.protectedWrites?.deletePrefix(MOODLE_TOKEN_PREFIX);
  } catch {
    throw new HayzenRpcError(
      "Unavailable",
      "Could not remove Moodle credentials. Data was not wiped. Check that Hayzen can write to its data folder, then try again.",
    );
  }
}

export function moodleConfig(universityId: UniversityId): MoodleDriverConfig {
  const uni = getUniversity(universityId);
  if (uni.id !== universityId || uni.lms?.driver !== "moodle_lms") {
    throw new HayzenRpcError(
      "Invalid",
      "This university does not have a configured Moodle service.",
    );
  }
  return uni.lms;
}

export async function moodleAccessStatus(
  secrets: SecretStore | undefined,
  universityId: UniversityId,
) {
  moodleConfig(universityId);
  const canStore = Boolean(secrets?.protectedWrites?.available);
  return { canStore, hasToken: canStore && Boolean(await secrets?.get(tokenKey(universityId))) };
}

export async function setMoodleAccess(
  secrets: SecretStore,
  universityId: UniversityId,
  token: string | null,
  fetcher?: Transport,
) {
  const config = moodleConfig(universityId);
  if (token === null) {
    await secrets.delete(tokenKey(universityId));
    return moodleAccessStatus(secrets, universityId);
  }
  if (!secrets.protectedWrites?.available) {
    throw new HayzenRpcError("Unavailable", "Unlock an OS keychain before saving Moodle access.");
  }

  const probe = await readMoodle(
    config,
    token,
    { kind: "courses", offset: 0, limit: 1 },
    undefined,
    fetcher,
  );
  try {
    parseMoodleCourses(probe, { ...config, universityId });
  } catch {
    throw new HayzenRpcError(
      "Unavailable",
      "The Moodle service did not return a compatible course list.",
    );
  }
  try {
    await secrets.protectedWrites.set(tokenKey(universityId), token);
  } catch {
    throw new HayzenRpcError("Unavailable", "Could not save Moodle access in the OS keychain.");
  }
  return moodleAccessStatus(secrets, universityId);
}

function noAuth(): HayzenRpcError {
  return new HayzenRpcError(
    "Unauthorized",
    "Moodle access is missing or expired. Update the approved service token in University settings.",
  );
}

async function readMoodle(
  config: MoodleDriverConfig,
  token: string,
  query: Query,
  signal?: AbortSignal,
  fetcher: Transport = fetch,
): Promise<unknown> {
  if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Moodle sync cancelled.");
  const url = new URL(`${config.basePath ?? ""}/webservice/rest/server.php`, config.origin);
  if (url.protocol !== "https:" || url.origin !== config.origin || url.search || url.hash) {
    throw new HayzenRpcError("Invalid", "The Moodle service configuration is invalid.");
  }
  const form = new URLSearchParams({
    wstoken: token,
    moodlewsrestformat: "json",
    wsfunction:
      query.kind === "courses"
        ? "core_course_get_enrolled_courses_by_timeline_classification"
        : "mod_assign_get_assignments",
  });
  if (query.kind === "courses") {
    form.set("classification", "inprogress");
    form.set("sort", "id ASC");
    form.set("limit", String(query.limit));
    form.set("offset", String(query.offset));
  } else {
    form.set("includenotenrolledcourses", "0");
    query.courseIds.forEach((id, i) => form.set(`courseids[${i}]`, id));
  }

  let response: Response;
  try {
    response = await fetcher(url, {
      // Moodle's official REST transport parses POST fields even for read-only functions.
      // Do not put the token in an address, send browser cookies, or follow a redirect.
      method: "POST",
      body: form,
      headers: { accept: "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
    });
  } catch {
    if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Moodle sync cancelled.");
    throw new HayzenRpcError(
      "Unavailable",
      "Could not reach the configured Moodle service. Check your connection or contact the school.",
    );
  }
  if (response.status === 401) throw noAuth();
  if (response.status === 403) {
    throw new HayzenRpcError(
      "Unavailable",
      "This Moodle service does not allow the requested read. Ask the Moodle administrator to check the service permissions.",
    );
  }
  if (response.status === 429) {
    throw new HayzenRpcError(
      "Unavailable",
      "Moodle is rate-limiting sync. Try again later; previous data was kept.",
    );
  }
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get("content-type")?.includes("application/json")
  ) {
    throw new HayzenRpcError(
      "Unavailable",
      "Moodle did not return the expected web-service response. Check whether your school enabled REST.",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = "";
  let data: unknown;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Moodle response limit exceeded.");
      }
      raw += decoder.decode(next.value, { stream: true });
    }
    data = JSON.parse(raw + decoder.decode()) as unknown;
  } catch {
    if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Moodle sync cancelled.");
    throw new HayzenRpcError(
      "Unavailable",
      "Moodle returned an invalid or oversized response. Previous data was kept.",
    );
  } finally {
    reader.releaseLock();
  }
  // Moodle may report a permission failure inside a successful HTTP JSON response.
  // Do not echo the remote message/debug information, arguments or response to the UI or logs.
  if (data && typeof data === "object" && ("exception" in data || "errorcode" in data)) {
    const errorCode = "errorcode" in data ? data.errorcode : "";
    if (errorCode === "invalidtoken" || errorCode === "expiredtoken") throw noAuth();
    throw new HayzenRpcError(
      "Unavailable",
      "Moodle refused the read. Ask the administrator to check that the required web-service functions are enabled.",
    );
  }
  return data;
}

function dueDisplay(due: Assessment["due"]): string {
  if (!due) return "No due date";
  if (!due.instant || due.dateOnly) return due.date ?? "No due date";
  const local = getLocalParts(new Date(due.instant), due.tz);
  return `${local.date} ${local.time}`;
}

export async function syncMoodleLms(params: {
  readonly universityId: UniversityId;
  readonly store: SemesterStore;
  readonly secrets?: SecretStore | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly emit: (event: SyncProgressEvent) => void;
  readonly fetcher?: Transport | undefined;
}) {
  const { universityId, store, secrets, signal, emit, fetcher } = params;
  const config = moodleConfig(universityId);
  const token = secrets?.protectedWrites?.available
    ? await secrets.get(tokenKey(universityId))
    : null;
  if (!token) throw noAuth();

  const observedAt = new Date().toISOString();
  const context = { ...config, universityId };
  const courses = new Map<string, Course>();
  const assessments = new Map<Assessment["id"], Assessment>();
  const sources = new Map<Source["id"], Source>();
  const proposedChanges: ProposeChangeInput[] = [];
  let offset = 0;
  let completed = false;
  const malformed = () =>
    new HayzenRpcError(
      "Unavailable",
      "Moodle returned malformed or out-of-scope data. Previous data was kept.",
    );

  emit({
    platform: "brightspace",
    phase: "fetching",
    message: "Reading your enrolled Moodle courses…",
    done: 0,
    total: 1,
  });
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await readMoodle(
      config,
      token,
      { kind: "courses", offset, limit: PAGE_SIZE },
      signal,
      fetcher,
    );
    let parsed: ReturnType<typeof parseMoodleCourses>;
    try {
      parsed = parseMoodleCourses(data, context);
    } catch {
      throw malformed();
    }
    if (parsed.nextOffset < offset || (parsed.nextOffset === offset && parsed.received !== 0)) {
      throw malformed();
    }
    for (const { moodleId, course } of parsed.courses) courses.set(moodleId, course);
    if (courses.size > MAX_COURSES) {
      throw new HayzenRpcError(
        "Unavailable",
        "Moodle returned too many active courses to sync safely. Previous data was kept.",
      );
    }
    if (parsed.nextOffset === offset) {
      completed = true;
      break;
    }
    offset = parsed.nextOffset;
  }
  if (!completed)
    throw new HayzenRpcError(
      "Unavailable",
      "Moodle course pagination did not finish. Previous data was kept.",
    );

  const prev = await store.getSemester();
  const oldById = new Map(prev.assessments.map((a) => [a.id, a]));
  const courseIds = [...courses.keys()];
  for (let i = 0; i < courseIds.length; i += MAX_COURSES_PER_REQUEST) {
    emit({
      platform: "brightspace",
      phase: "fetching",
      message: "Reading your Moodle assignments…",
      done: i,
      total: courseIds.length,
    });
    const batch = courseIds.slice(i, i + MAX_COURSES_PER_REQUEST);
    const data = await readMoodle(
      config,
      token,
      { kind: "assignments", courseIds: batch },
      signal,
      fetcher,
    );
    let rows: ReturnType<typeof parseMoodleAssignments>;
    try {
      rows = parseMoodleAssignments(
        data,
        new Map(batch.map((id) => [id, courses.get(id)!])),
        context,
        observedAt,
      );
    } catch {
      throw malformed();
    }
    for (const { assessment, source } of rows) {
      if (assessments.has(assessment.id)) continue;
      sources.set(source.id, source);
      const old = oldById.get(assessment.id);
      if (
        old &&
        (old.due?.instant ?? old.due?.date) !== (assessment.due?.instant ?? assessment.due?.date)
      ) {
        proposedChanges.push({
          courseId: old.courseId,
          entityType: "assessment",
          entityId: old.id,
          entityTitle: old.title,
          field: "due",
          oldValue: old.due ?? null,
          newValue: assessment.due ?? null,
          oldDisplay: dueDisplay(old.due),
          newDisplay: dueDisplay(assessment.due),
          reason: assessment.due
            ? "Moodle published a new due date."
            : "Moodle removed this due date.",
          proposedBy: "moodle_sync",
          sourceIds: [source.id],
        });
        const { due: _due, ...unchanged } = assessment;
        assessments.set(assessment.id, { ...unchanged, ...(old.due ? { due: old.due } : {}) });
      } else assessments.set(assessment.id, assessment);
    }
  }
  if (signal?.aborted) throw new HayzenRpcError("Unavailable", "Moodle sync cancelled.");

  emit({
    platform: "brightspace",
    phase: "reconciling",
    message: "Saving your Moodle courses on this device…",
    done: courses.size,
    total: courses.size,
  });
  return store.applyBrightspaceSync({
    universityId,
    lmsDriver: "moodle_lms",
    courses: [...courses.values()],
    assessments: [...assessments.values()],
    sources: [...sources.values()],
    proposedChanges,
    syncedAt: observedAt,
  });
}
