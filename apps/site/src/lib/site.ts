export const REPO = "omaribrahim6/hayzen";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const ISSUES_URL = `${REPO_URL}/issues`;
export const CONTRIBUTING_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;
export const UNIVERSITIES_GUIDE_URL = `${REPO_URL}/blob/main/CONTRIBUTING-UNIVERSITIES.md`;
export const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`;
export const USER_GUIDE_URL = `${REPO_URL}/blob/main/docs/user/README.md`;
export const THEMES_GUIDE_URL = `${REPO_URL}/blob/main/docs/user/themes.md`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
export const ANALYTICS_PRIVACY_URL = "https://analytics.hayzen.ca/privacy";

export const FROM_SOURCE_CMD = `git clone ${REPO_URL}.git
cd hayzen
pnpm install
pnpm build
pnpm --filter @hayzen/desktop start`;

/** Universities with a built-in manifest in packages/core/src/universities.ts. */
export const UNIVERSITIES = [
  {
    id: "carleton",
    name: "Carleton University",
    location: "Ottawa, Canada",
    sso: "MyCarletonOne",
    systems: ["Brightspace", "Carleton Central (Banner)", "myAudit (uAchieve)"],
    pulls: [
      "Courses, assignments, quizzes, live gradebook, announcements, and course files",
      "Weekly class timetable with buildings, rooms, instructors, and CRNs",
      "Official exam schedule with seat rows, transcript, CGPA, standing, and holds",
      "Degree audit progress and remaining requirement blocks",
    ],
    note: "One MyCarletonOne sign-in covers all three portals automatically.",
  },
  {
    id: "uottawa",
    name: "University of Ottawa",
    location: "Ottawa, Canada",
    sso: "uOttawa Microsoft SSO",
    systems: ["Brightspace", "uoCampus", "Academic Requirements"],
    pulls: [
      "Courses, assignments, quizzes, gradebook, announcements, and course files",
      "Class schedule, exam timetable, grades, and transcript records",
      "Academic requirements and program progress",
    ],
    note: "One uOttawa Microsoft sign-in covers Brightspace and uoCampus.",
  },
] as const;

/** The read-only tools external MCP clients get. tools.test.ts in apps/server checks this list. */
export const MCP_TOOL_GROUPS = [
  {
    group: "Semester & Today",
    tools: [
      { name: "list_terms", desc: "List synced academic terms and active term status." },
      {
        name: "get_today",
        desc: "Ranked agenda of upcoming classes, exams, deadlines, and recent announcements.",
      },
      {
        name: "search_semester",
        desc: "Full-text search across courses, assessments, files, and announcements.",
      },
      {
        name: "get_source",
        desc: "Read archived syllabus excerpts, notes, or synced documents by citation ID.",
      },
      {
        name: "tool_search",
        desc: "Find the right specialized tool by keyword instead of loading them all.",
      },
    ],
  },
  {
    group: "Courses & Grades",
    tools: [
      {
        name: "get_course",
        desc: "Full course snapshot: grading scheme, scores, weights, and linked files.",
      },
      {
        name: "get_assessment",
        desc: "Inspect one assignment, quiz, or exam with submission and availability windows.",
      },
      {
        name: "simulate_grade",
        desc: "Exact final-exam target and drop-lowest / hurdle math in tested code.",
      },
      {
        name: "optimize_study_roi",
        desc: "Rank open work across courses by grade leverage, urgency, and risk.",
      },
      {
        name: "draft_professor_email",
        desc: "Look up instructor contact details and course facts for an accurate email draft.",
      },
    ],
  },
  {
    group: "Schedule, Exams & Study Time",
    tools: [
      {
        name: "get_class_schedule",
        desc: "Weekly timetable with rooms, buildings, instructors, and DST-safe times.",
      },
      {
        name: "get_exam_schedule",
        desc: "Official final exam dates, times, rooms, and seat rows.",
      },
      {
        name: "exam_conflict_check",
        desc: "Flag overlapping exams, tight gaps, and three exams within 24 hours.",
      },
      {
        name: "find_study_slots",
        desc: "Deterministic free-block finder around classes, exams, and deadlines.",
      },
      {
        name: "workload_heatmap",
        desc: "Group upcoming work and exams by week to show crunch weeks early.",
      },
    ],
  },
  {
    group: "Transcript, CGPA & Degree",
    tools: [
      {
        name: "get_transcript_and_cgpa",
        desc: "Official final grades, credits earned, academic standing, and CGPA.",
      },
      {
        name: "simulate_cgpa",
        desc: "What-if CGPA projection on your university's exact grading scale.",
      },
      {
        name: "get_degree_audit",
        desc: "Parsed degree audit blocks, completed credits, and open requirements.",
      },
      {
        name: "prereq_chain_check",
        desc: "Check prerequisite chains against earned transcript credits.",
      },
      { name: "elective_gap_analyze", desc: "Identify remaining elective and breadth gaps." },
      {
        name: "university_guide",
        desc: "Official guidance on exam deferrals, absences, and deadlines.",
      },
    ],
  },
  {
    group: "Files & Notes",
    tools: [
      { name: "material_list", desc: "Find course files by course, title, or module." },
      {
        name: "material_outline",
        desc: "Headings per page, and where your highlights and notes are.",
      },
      {
        name: "material_search",
        desc: "Search inside every PDF, slide deck, and note, down to the page.",
      },
      {
        name: "material_read_pages",
        desc: "Read exact pages along with your highlights and margin notes.",
      },
      {
        name: "annotations_list",
        desc: "Your highlights, notes, and iPad handwriting by course or tag.",
      },
    ],
  },
  {
    group: "Review",
    tools: [
      { name: "flashcard_due_list", desc: "Flashcards due now, with memory stability and dates." },
      {
        name: "compile_study_sheet",
        desc: "Gather highlighted formulas and exam notes into one study sheet.",
      },
    ],
  },
] as const;

export const MCP_TOOL_COUNT = MCP_TOOL_GROUPS.reduce((n, g) => n + g.tools.length, 0);
