# Adding Your University to Hayzen

Hayzen is designed so any student from any university can add first-class support for their school — often in **under 40 lines of TypeScript** — because most universities run on a small set of shared platforms:

| Layer                                                                  | Supported Reusable Drivers                                      | Examples                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **LMS** (courses, live grades, assignments, quizzes, syllabi)          | `brightspace_d2l`, `canvas_lms`, `blackboard_lms`, `moodle_lms` | Brightspace: Carleton, uOttawa, Waterloo, McGill, TMU, Queen's, Sheridan, Guelph, Western, Bentley, McMaster, Calgary. Canvas: UIUC, U of T, Ontario Tech, UW Seattle, USask. Blackboard Ultra: Seneca. Moodle: York, Concordia                        |
| **SIS** (weekly timetable, rooms, official grades, CGPA, holds, exams) | `ellucian_banner_ssb`, `peoplesoft_cs`                          | Banner: Carleton Central, McGill Minerva, Dalhousie, MUN. PeopleSoft Campus Solutions: uOttawa uoCampus, TMU MyServiceHub, Western Student Center, Waterloo Quest, McMaster Mosaic, Sheridan myStudentCentre, and many schools with a "Student Center" |
| **Degree Audit** (remaining graduation requirements, major CGPA)       | `uachieve_audit`, `peoplesoft_cs`                               | uAchieve: Carleton myAudit, UIUC. PeopleSoft "My Academic Requirements": uOttawa, TMU                                                                                                                                                                  |

## How Single-SSO Works

When your university uses one shared Identity Provider (Microsoft Entra, ADFS, Shibboleth, CAS), Hayzen stores cookies in one isolated Electron partition per school. When the campus permits a shared SSO session, one sign-in can authenticate the configured platforms. Hayzen does not collect university passwords.

## Step-by-Step: Add Your School

1. Open [packages/core/src/universities.ts](packages/core/src/universities.ts).
2. Add an entry to `BUILTIN_UNIVERSITIES` with your school's slug (e.g. `mcgill`, `dalhousie`):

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
if your school has non-letter failing grades that count in the GPA, and `creditGrades` for designations
that earn credit without counting in it. If opening the Student Center directly does not sign you in,
set `sis.ssoEntryUrl` to the link your portal opens (see the `tmu` entry). If the semester after Fall is
called Spring rather than Winter, set `semesters: ["Spring", "Summer", "Fall"]`. If your school runs both
Winter and Spring, set `semesters: ["Winter", "Spring", "Fall"]`: Hayzen then treats Spring as May to August.
A school on quarters lists all four, with Autumn as `"Fall"` (see the `washington` entry).

If the student portal needs its own sign-in after the LMS, set `separateSisSignIn: true` (see the `western` entry).
An expired LMS session then does not stop the portal from syncing. On PeopleSoft, also set `sis.holdsPage`: Hayzen
reads it to confirm sign-in finished. If there is no My Course History, set `sis.termGrades` to the
standard View My Grades page (a term list, then one page per term; see the `waterloo` entry). `sis.postedGrades` is
for a page with a session dropdown. That parser currently reads Western's layout, so check yours before relying on it.

If online courses have no class time in the timetable, set `timetableOmitsOnlineCourses: true` (see the `waterloo`
entry). Hayzen otherwise hides LMS courses that the timetable does not list, and skips a term with only such courses.

If some subjects count in neither the average nor the credit total, such as credit/no credit co-op courses, list them
in `uncountedSubjects` (see the `waterloo` entry). CGPA projections then leave their courses out.

If course numbers at a Brightspace school have five digits ("INFO 16611"), set `lms.fiveDigitCourseCodes: true`
(see the `sheridan` entry). Elsewhere Hayzen reads five digits as a term, section or class number.

If final grades are numbers out of 100 and the average is the average of those numbers, turn on percentage grades:

```ts
gpaMaximum: 100,
letterGrades: [],
gradePoints: { WF: 32 }, // only the non-numeric grades that count in the average, with their official value
failingGrades: ["WF"], // non-numeric grades that earn no credit
percentGrades: { passMark: 50 }, // a number below this counts in the average but earns no credit
```

If the school raises low marks to a fixed value in averages, add `averageFloor` to `percentGrades` (Western counts
anything below 40 as 40). It changes averages only, never the grade shown or the credit earned.

Hayzen then shows percentages without letters. Take every value from your school's official grading policy.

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
fallback to alternate hosts when a campus blocks access. The current grade is Canvas's own total. Group
weights, point shares, lowest-score drops and extra credit are imported when they add up to that total,
and left out when they do not. If your course numbers end in a level letter that belongs to the code
("CSCI 1060U"), set `courseLevelLetter: true` (see the `ontariotechu` entry). Standalone quizzes, modules, files and any other
assignment group weight formulas are not imported in this first driver. A Canvas manifest does not
establish SIS or audit support by itself. See the `uiuc` entry for a built-in Canvas school; each
school still needs its own verified manifest.

3. Run the checks CI runs (format, lint, typecheck, tests). `pnpm fmt` fixes formatting:
   ```bash
   pnpm check
   ```
4. **Never commit personal student data** (student IDs, real grades, names, cookies, or tokens). If you add a custom parser (e.g. for your school's exam schedule page), write unit tests using anonymized fixture HTML in `packages/core/src/`.
5. Open a Pull Request! The school picker in the app and the list on hayzen.ca both read these manifests, so there is no second list to edit.

### Moodle coursework

Set `lms.driver` to `moodle_lms`, specify a bare HTTPS `origin` and IANA `timeZone`, and set `basePath` only for a subdirectory such as `/learn`. The dashboard must support Moodle's active courses and timeline AJAX services. Check sign-in, time zones, deadlines and expired sessions on your campus before submitting a manifest. The driver reads due and close events for active courses starting 30 days ago. Submitted work may disappear from Moodle's timeline. No grades or files are imported.
