# Adding Your University to Hayzen

Hayzen is designed so any student from any university can add first-class support for their school — often in **under 40 lines of TypeScript** — because most universities run on a small set of shared platforms:

| Layer                                                                  | Supported Reusable Drivers                    | Examples                                                                                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **LMS** (courses, live grades, assignments, quizzes, syllabi)          | `brightspace_d2l`, `canvas_lms`, `moodle_lms` | Carleton, uOttawa, Waterloo, McGill, TMU, Queen's                                                                                                 |
| **SIS** (weekly timetable, rooms, official grades, CGPA, holds, exams) | `ellucian_banner_ssb`, `peoplesoft_cs`        | Banner: Carleton Central, McGill Minerva, Dalhousie, MUN. PeopleSoft Campus Solutions: uOttawa uoCampus, and many schools with a "Student Center" |
| **Degree Audit** (remaining graduation requirements, major CGPA)       | `uachieve_audit`, `peoplesoft_cs`             | uAchieve: Carleton myAudit. PeopleSoft "My Academic Requirements": uOttawa                                                                        |

## How Single-SSO Works

When your university uses one shared Identity Provider (Microsoft Entra, ADFS, Shibboleth, CAS), Hayzen stores cookies in one isolated Electron partition per school. When the campus permits a shared SSO session, one sign-in can authenticate the configured platforms. Hayzen does not collect university passwords.

## Step-by-Step: Add Your School

1. Open [packages/core/src/universities.ts](packages/core/src/universities.ts).
2. Add an entry to `BUILTIN_UNIVERSITIES` with your school's slug (e.g. `mcgill`, `waterloo`, `dalhousie`):

```ts
mcgill: {
  id: "mcgill",
  name: "McGill University",
  shortName: "McGill",
  domain: "mcgill.ca",
  brightspaceOrigin: "https://mycourses2.mcgill.ca",
  portalName: "Minerva",
  portalUrl: "https://horizon.mcgill.ca/",
  gpaMaximum: 4.0,
  courseExample: "COMP 251",
  ssoIdpHost: "login.microsoftonline.com",
  letterGrades: [
    ["A", 85], ["A-", 80], ["B+", 75], ["B", 70],
    ["B-", 65], ["C+", 60], ["C", 55], ["D", 50],
  ],
  gradePoints: { A: 4.0, "A-": 3.7, "B+": 3.3, B: 3.0, "B-": 2.7, "C+": 2.3, C: 2.0, D: 1.0, F: 0 },
  lms: {
    driver: "brightspace_d2l",
    origin: "https://mycourses2.mcgill.ca",
  },
  sis: {
    driver: "ellucian_banner_ssb",
    origin: "https://horizon.mcgill.ca",
    ssoEntryUrl: "https://horizon.mcgill.ca/pban1/twbkwbis.P_WWWLogin",
    basePath: "/pban1",
  },
},
```

For a PeopleSoft Campus Solutions school, copy the `uottawa` entry instead: `sis` and `audit` take the
`peoplesoft_cs` driver with your school's `origin`, `componentBase` (the `/psc/<site>/EMPLOYEE/SA/c/`
prefix you see in Student Center URLs) and component names. Set `failingGrades` / `zeroPointGrades`
if your school has non-letter failing grades that count in the GPA.

### Canvas manifests

For a Canvas school, omit the legacy `brightspaceOrigin` field and use this LMS entry (the host below
is a placeholder, not a configured university):

```ts
lms: {
  driver: "canvas_lms",
  origin: "https://canvas.example.edu", // bare campus Canvas origin; no trailing slash or path
  timeZone: "America/Toronto", // IANA fallback; an explicit Canvas course timezone wins
},
```

Canvas sync is desktop-only. Sign in on the campus's normal Canvas page in Hayzen. The driver uses
only read-only REST calls inside that same browser session. It syncs active student courses, effective
assignment deadlines, the student's own released submissions and grades, quiz-backed assignments,
and recent published course announcements. It does not provision accounts, request API tokens, or
fallback to alternate hosts when a campus blocks access. Standalone quizzes, modules and files, and
assignment group weight formulas are not imported in this first driver. A Canvas manifest does not
establish SIS or audit support by itself. No Canvas host ships by default; each school needs a
separately verified manifest.

### Moodle manifests

Moodle support is an explicit, read-only desktop integration for schools that permit external web
services. It is **not** a single-sign-on integration and does not use the Moodle web login to obtain
an API credential. Omit `brightspaceOrigin`, and configure the school's bare HTTPS origin and an
IANA time zone. If Moodle is installed inside a subdirectory, add that path separately.

```ts
lms: {
  driver: "moodle_lms",
  origin: "https://moodle.example.edu", // Placeholder only.
  basePath: "/moodle", // Omit when Moodle is installed at the origin root.
  timeZone: "America/Toronto",
},
```

Ask the school's Moodle administrator to enable REST and authorize a **restricted external service**
for the student, with exactly these read-only functions:

- `core_course_get_enrolled_courses_by_timeline_classification`
- `mod_assign_get_assignments`

The administrator adds the ordinary student account to the service’s authorized users, grants REST
access, and issues the service token in **Site administration → Server → Web services → Manage tokens**. Use the expiry and any site-imposed access restrictions. See Moodle's
[external services documentation](https://moodledev.io/docs/4.5/apis/subsystems/external) and
[administrator setup guide](https://docs.moodle.org/405/en/Using_web_services). Do not use an
administrator account or enter your university password in the token field.

In Hayzen Desktop, select the configured school in **Settings → University**, paste the approved
token, and choose **Save & sync**. Hayzen needs an available OS keychain to save it. If a school
does not grant this access, Moodle sync cannot run. Use **Remove token** to forget it on this
device; the school controls revocation.

This first driver imports in-progress courses and visible assignments, including the student's
effective deadlines. It does not import gradebook grades/weights, submissions, quizzes, calendar
events, modules, files, or announcements, and it does not overwrite Brightspace data. No Moodle host
is configured or claimed to be verified by default.

3. Run the checks CI runs (format, lint, typecheck, tests). `pnpm fmt` fixes formatting:
   ```bash
   pnpm check
   ```
4. **Never commit personal student data** (student IDs, real grades, names, cookies, or tokens). If you add a custom parser (e.g. for your school's exam schedule page), write unit tests using anonymized fixture HTML in `packages/core/src/`.
5. Open a Pull Request!
