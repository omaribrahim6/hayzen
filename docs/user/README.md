# Using Hayzen

Hayzen is a 100% free, open-source, local-first AI desktop workspace for university students. All of your courses, grades, course materials, flashcards, timetable, exam schedule, transcript, and chats stay on your own computer.

## Install & Update

Download Hayzen from [hayzen.ca](https://hayzen.ca) or the [latest GitHub release](https://github.com/omaribrahim6/hayzen/releases/latest):

- **Windows:** run `Hayzen-<version>-win-x64.exe`. It installs for your account only (no admin prompt) and adds Hayzen to the Start menu. If SmartScreen warns about an unrecognized app, choose **More info → Run anyway**.
- **macOS:** open the `.dmg` for your Mac (**Apple silicon** or **Intel**) and drag Hayzen into Applications. If macOS says it can't verify the developer, go to System Settings → **Privacy & Security** and choose **Open Anyway** the first time.
- **Linux:** install the `.deb` with `sudo apt install ./<file>.deb`, or make the `.AppImage` executable (`chmod +x`) and run it. Both update themselves.

Hayzen checks for updates and downloads them in the background, then installs them the next time you quit. To get one right away, click **Restart to update** at the bottom of the sidebar. Your data stays where it is. **Settings → Updates** shows your version and lets you check by hand.

Two cases need a click from you:

- **Linux `.deb`:** the update downloads by itself, but installing it asks for your password, so it waits until you click **Restart to update**. If `/etc/apt/sources.list.d/hayzen.sources` is on your computer, `sudo apt update && sudo apt upgrade` updates Hayzen too. This adds a third-party software source. Its signing key is scoped to that source, which apt also considers for other packages. If Hayzen was open, quit and reopen it afterwards. Delete that file if you don't want apt to update Hayzen. To uninstall, use `sudo apt purge hayzen`, because `remove` leaves that file behind.
- **macOS, when Hayzen can't replace itself** (it isn't in Applications, or your account can't change apps there): an **Update available** pill opens the release page. Download the new `.dmg` and drag Hayzen into Applications again.

## 1. Connect Your University (1-Click Sign in & Sync)

On first launch, choose your university and sign in on its own page, or select **Skip setup** to go straight to Today. A new installation opens with a separate demo semester. **Connect an AI provider** is optional and separate from your university login.

Select **Take the tour** for five short pointers inside the workspace. Move with **Next** and **Back**, or leave at any point with **Skip tour** or **Esc**. Under **Settings → University**, use **Open setup** to review your connections or **Take the tour** to replay the guide. Neither action signs you in or changes your semester on its own.

To connect later, or to sign in again:

1. Open **Settings → University** (or click the **University** status pill at the bottom of the sidebar) and choose your school.
2. Click **Sign in & sync** to open your university's official login page (including Duo / MFA) and immediately run a sync once authenticated. Hayzen never sees or stores your university password. The sign-in window's title bar starts with the address of the site you are on, so you can check it is your university's login site before typing your password.
3. On single-SSO schools like **Carleton University**, that one login automatically syncs:
   - **Brightspace** — active courses, assignments, quizzes, live gradebook, announcements, course content files, and syllabus excerpts
   - **Carleton Central** — weekly class timetable (buildings, rooms, instructors, CRNs), official exam schedule (including seat rows), official final grades & CGPA, academic standing, and holds
   - **myAudit** — degree audit progress and remaining graduation requirements

   At the **University of Ottawa**, the same single Microsoft sign-in syncs Brightspace plus:
   - **uoCampus** — weekly class timetable (rooms, instructors, class numbers), official midterm and final exam schedule (every room for split exams), official final grades & CGPA from your course history, and holds
   - **My Academic Requirements** (uoCampus) — degree requirements, units still needed, and the courses that would satisfy them

   At the **University of Illinois Urbana-Champaign**, sign in with your NetID. The degree audit asks for its own MFA approval, so choose **Sign in again** on its row if it does not connect by itself. Hayzen syncs:
   - **Canvas** — active courses, assignment deadlines, your submissions and released grades, and announcements. "OPEN LEARNING" sites (orientation, workshops, advising) are left out
   - **Degree audit** — requirement progress and the courses that would satisfy what is left. Hayzen reads your most recent audit, so request one in the Degree Audit System first. That system is offline from 12:01 to 6:00 a.m. Central

   Your UIUC timetable, exams and official grades do not sync yet, because Student Self-Service runs Banner 9. Illinois has no campus-wide percentage scale, so projected letter grades use common cutoffs (A from 93%); check each course's syllabus.

   At **Toronto Metropolitan University**, one sign-in on the university's CAS page syncs:
   - **D2L Brightspace** — active courses, assignments, quizzes, live gradebook, announcements, and course content files
   - **MyServiceHub** — weekly class timetable (rooms, instructors, class numbers), the official exam schedule once it is posted, official final grades & CGPA from your course history, and holds

   - **Advisement Report** (MyServiceHub) — requirement progress, counted in courses, and the courses that would satisfy what is left

   TMU makes you accept a notice before it opens the Advisement Report. Hayzen shows you the whole notice first, with the links TMU asks you to read: choose **Review notice** on the Degree Audit row, then **Agree & sync**. Until you agree, Hayzen does not open the report; everything else still syncs. After that, Hayzen presses "View Advisement Report" for you each time it syncs. **Turn off** on the same row stops this, and so does disconnecting.

   Letter grades and GPA use TMU's 4.33 scale.

   At the **University of Toronto**, sign in with your UTORid and UTORMFA. Hayzen syncs:
   - **Quercus** (Canvas) — active courses, assignment deadlines, your submissions and released grades, and announcements. Sites in Quercus's "Default Term" (programs, communities) are left out

   Your ACORN timetable, exams and official grades, and your Degree Explorer audit, do not sync yet. Projected letter grades use U of T's undergraduate scale (A from 85%).

   At **Ontario Tech University**, sign in with your student number and network password. Hayzen syncs:
   - **Canvas** (`learn.ontariotechu.ca`) — active courses, assignment deadlines, your submissions and released grades, and announcements. Sites in Canvas's "Default Term" (advising, student life) are left out

   Your MyOntarioTech timetable, exams and official grades do not sync yet. Projected letter grades and GPA use Ontario Tech's undergraduate 4.3 scale (A+ from 90%, D from 50%; no C-, D+ or D-).

   Select **York University (Keele Campus)** and sign in to [eClass](https://eclass.yorku.ca/) with Passport York. This connection reads active courses and due or closing dates visible in the Moodle timeline. Submitted work may disappear from the timeline. [Import your timetable](#import-a-york-timetable) separately from Calendar. Grades, files and degree audits do not sync. Projections use York's undergraduate nine-point scale. Percentage cutoffs are guidelines.

   Select **Concordia University (Montreal)**, click **LOGIN** on [Moodle](https://moodle.concordia.ca/moodle/my/) and sign in with your Concordia account. Then click **Sign in again** beside **SIS Portal** to connect the Student Centre separately.
   - **Moodle** syncs active courses and due or closing dates on your timeline. Submitted work may disappear from the timeline. Moodle grades and files do not sync.
   - **Student Centre** syncs your weekly timetable and official grades from My Course History. It also syncs your declared program when My Academics lists a single undergraduate or graduate career with one program. Between terms, look for the upcoming schedule on **Today** or open a week in that term on **Calendar**. The degree audit uses the same Student Centre session to generate and expand the Academic Requirements Report for an unambiguous undergraduate or graduate career. Only the reported requirements and explicit credit progress are imported. Overall credit totals and GPA remain blank when not available in the report. Confirm graduation eligibility with your academic advisor.
   - **Exam dates** are experimental. Hayzen checks My Exam Schedule, but no exams were posted during testing. Confirm your dates in the Student Centre.

   GPA projections use Concordia's undergraduate 4.3 scale. Hayzen leaves percentages unconverted because the university calendar lists no common cutoffs.

   At **Sheridan College**, sign in on SLATE with your Sheridan Microsoft account (click **Log into SLATE** on the SLATE login page if prompted). Hayzen syncs:
   - **SLATE** (Brightspace at `slate.sheridancollege.ca`) — active courses, assignments, quizzes, live gradebook, announcements, and course content files

   - **myStudentCentre** — weekly timetable, course history with official grades, program GPA, and the status of each semester in Academic Progress. Courses you are registered in appear in the sidebar until SLATE opens them.

   Exams do not sync yet, and the audit shows whether each semester is satisfied, not which courses remain. Projected letter grades and GPA use Sheridan's 4.0 scale (A+ from 90%, A from 85%, D from 50%; no B-, C- or D-; final percentages round to the nearest whole number).

   At the **University of Guelph**, sign in on CourseLink with your Central Login Microsoft account (click **Sign In** on the CourseLink login page if prompted). Hayzen syncs:
   - **CourseLink** (Brightspace at `courselink.uoguelph.ca`) — active courses, assignments, quizzes, live gradebook, announcements, and course content files

   Your WebAdvisor timetable, exams, official grades, and academic evaluation do not sync yet (WebAdvisor runs Ellucian Colleague Self-Service). Grades and averages use Guelph's 0–100 percentage scale with 50% as the pass mark.

   At **Western University**, choose **Log in with your Western account** on [OWL Brightspace](https://westernu.brightspace.com/) for coursework and live grades. Use **Sign in** on the **Student Center** row to sync your timetable, holds, and posted grades from every academic session Student Center lists. Grade projections use the [undergraduate percentage rules](https://www.registrar.uwo.ca/services/transcripts.html).

   Use **Sign in** on the **Western Exam Schedule** row to connect One Experience separately and sync scheduled exams with published start times and durations.

   **Degree & Transcript** shows your declared program and the averages and review code from your selected Grade Report – Progression session when Student Center makes them available.

   At the **University of Waterloo**, sign in with your WatIAM account and Duo. Hayzen syncs:
   - **LEARN** (D2L Brightspace) — active courses, assignments, quizzes, live gradebook, announcements, and course content files
   - **Quest** — weekly class timetable (rooms, instructors, class numbers), course titles, final grades from every term and holds

   Degree requirements and your Odyssey exam schedule do not sync yet. A midterm slot in Quest (TST) shows as a lecture, not as an exam. If a course has two LEARN sites, Hayzen may read only one of them.

   LEARN grades show as percentages, without letters. Final grades show as in Quest, so a Laurier course has a letter and a PD course a code such as CR. They can change until Waterloo makes them official, so sync again after that date. Averages are Hayzen's own calculation by Waterloo's undergraduate rules: any grade below 32 counts as 32, and PD, COOP and WKRPT courses do not count. Because Quest's grades page does not flag repeats, Hayzen counts both attempts of a repeated course in the credits, and your faculty can leave other courses out of your average, so check your unofficial transcript for the official numbers.

   At **Bentley University**, sign in with your Bentley Microsoft account. Hayzen syncs:
   - **Brightspace** (`brightspace.bentley.edu`) — active courses, assignments, quizzes, live gradebook, announcements, and course content files

   Your Workday Student timetable, official grades and academic progress do not sync yet. Projected letter grades and GPA use Bentley's undergraduate 4.0 scale (A from 95%, D- from 60%; no A+). A syllabus can set different ranges, so check each course's.

   At the **University of Washington (Seattle)**, sign in with your UW NetID. Hayzen syncs:
   - **Canvas** (`canvas.uw.edu`) — active courses, assignment deadlines, your submissions and released grades, and announcements

   Your MyUW schedule, exams and official grades, and your degree audit, do not sync yet. UW has no campus-wide percentage scale, so Hayzen shows percentages without converting them to a grade. GPA projections use UW's undergraduate numeric grades (4.0 to 0.7, and 0.0).

   At the **University of Saskatchewan**, sign in through Canvas with your USask NSID. Hayzen syncs active courses, assignment deadlines, your submissions and released grades, and announcements from `canvas.usask.ca`. Your PAWS timetable, exams, official grades, and Degree Works audit do not sync.

   At the **University of Calgary**, sign in to D2L with your UCalgary account. If the SIS Portal or Degree Audit row does not connect by itself, choose **Sign in** on that row. Hayzen syncs:
   - **D2L** (Brightspace at `d2l.ucalgary.ca`) — active courses, assignments, quizzes, live gradebook, announcements, and course content files
   - **My UCalgary** — weekly class timetable, official final grades from every term, your program, and the exam schedule when Student Centre posts one
   - **Academic Requirements** (My UCalgary) — requirement progress. The report lists no overall GPA or credit total, so Hayzen leaves those out

   Holds do not sync, so check My UCalgary for them. UCalgary has no campus-wide percentage scale, so Hayzen shows percentages without converting them to a letter.

   At **Seneca Polytechnic**, sign in with your Seneca Microsoft account. Hayzen syncs:
   - **Learn@Seneca** (Blackboard Learn Ultra at `learn.senecapolytechnic.ca`) — active courses, gradebook deadlines, released grades, overall coursework totals, and announcements
   - **Student Home** (`studenterp.senecapolytechnic.ca`) — Fluid class schedule and Academic Records course history

   Projected letter grades and GPA use Seneca's 4.0 scale (A+ from 90% and A from 80% both equal 4.0; no minus grades; DNA counts as 0.0, while DNC, SAT, and UN stay out of the GPA).

   At **McMaster University**, sign in with your McMaster Microsoft account. Hayzen syncs:
   - **Avenue to Learn** (Brightspace at `avenue.cllmcmaster.ca`) — active courses, assignments, quizzes, live gradebook, announcements, and course content files
   - **Mosaic** — class schedule, exam schedule, official course history, holds and Academic Advisement Report

   Projected letter grades and GPA use McMaster's undergraduate 12-point scale (A+ from 90%, D- from 50%). P, CR, COM and T earn credit outside the GPA.

### Import a York timetable

After connecting eClass, open **Calendar → Import York timetable → Read timetable from York**. Sign in if asked, then choose the session in Plot My Timetable. If the table does not appear, copy the nine columns from Course through Room above the visual grid and paste them into Hayzen. Choose **Review classes**.

Check the dates and course matches before saving. Choose **Calendar only** for a class missing from eClass. Include every class for the dates you import. Saving replaces previously imported York meetings with overlapping dates and keeps separate terms. Meetings repeat weekly within the listed dates. Check York for cancellations, holidays and reading weeks. Import again after a schedule change.

**How Hayzen keeps your course list honest and clean:**

- **Honest session checks:** Hayzen checks whether a live session cookie exists in its isolated browser partition without spawning hidden windows or exposing cookies. If your university SSO expires, Hayzen marks the connection as needing sign-in rather than faking a successful sync.
- **Background refresh (optional).** In **Settings → University**, turn on **Refresh Brightspace courses in the background** after your first sync. While the desktop app is open, Hayzen re-syncs your courses about every 30 minutes with your current sign-in, outside your notification quiet hours. It never asks you to sign in: when your session expires, the connection shows **Sign in again** and refresh waits until you do. SIS and degree audit still sync manually. Deadline changes still go to your Inbox for approval.
- **Automatic Lab / Tutorial merging:** Companion Brightspace shells (such as separate Lab or Tutorial sections) are automatically merged into their parent course so deadlines, files, and grades stay in one place.

Don't see your university yet? Anyone can add a school in under 40 lines — see [CONTRIBUTING-UNIVERSITIES.md](../../CONTRIBUTING-UNIVERSITIES.md) or file a [University integration request](../../.github/ISSUE_TEMPLATE/university_request.yml).

### Preview a Banner 9 or Degree Works export

Open **Settings → Data → Preview campus exports**. The preview reads only what you choose, never saves, syncs or uploads it, and forgets it when you close the panel.

- **Banner 9:** If your school offers the email export under **View Registration Information**, choose its `.ics` attachment. Recurring classes are listed once, not expanded.
- **Degree Works:** In **Student View**, choose **Print** and paste the **Credits required** and **Credits applied** lines from one block, plus **Catalog year** if shown. Applied credits can include classes in progress; this is not a graduation check.

### Browse an earlier semester

After a sync identifies a later semester, open **Courses → Viewing term** and select the earlier term. At a Canvas school that happens once Canvas stops listing the earlier semester's courses, so both can show for a few weeks. Expand a course to see its grades, saved outline, materials, annotations and flashcards. The archive is read-only: returning to Today, checking notifications or syncing still uses the current semester. Chat history and unfiled personal notebooks stay on your desk. You can also ask “How did I do in COMP 1001 in Fall 2026?”; include the term when asking about a retake.

A transcript update or an empty enrollment list alone does not trigger rollover. Nor does a timetable for a semester that has not started: when your student portal lists next semester's classes early, Hayzen keeps the current semester (so its grades keep syncing) and switches seven days before the first class, or sooner if your course site moves to the new semester itself. Until then, the new semester's classes are listed on Plan and appear in Calendar from their first day, if your portal gives their dates. Once your exams and deadlines are behind you, Today says to enjoy your break and when classes start, until the day they do. If the previous and incoming terms cannot be distinguished reliably, Hayzen will not automatically move your data. Archives begin with semesters stored when you upgrade; a previously deleted semester cannot be recovered by this feature.

## 2. Study with Side View, Drag-and-Drop Materials & FSRS Flashcards

Hayzen pairs your AI workspace with a resizable **Side View** (`Ctrl+J` / `⌘+J`) so you can read slides, inspect cited evidence, and review flashcards alongside chat. The sidebar on the left resizes too: drag its edge, or double-click the edge to reset it:

- **Supported course materials:** Import local **PDF, PPTX, DOCX, and Markdown** files—or open materials synced from Brightspace. Every document is indexed locally with **BM25 full-text search** so both you and your AI can find exact pages in milliseconds.
- **Universal drag-and-drop:** Drag any supported file from your computer (or a course's files list) onto the Hayzen window or chat composer to import it, open it in the Side View, and attach it directly as an AI context chip.
- **Semantic highlights & FSRS flashcards:** Highlight key passages while reading in the Side View, turn concepts into **FSRS spaced-repetition flashcards**, and review due cards directly in the Side View without leaving your workspace.
- **Page-linked citations:** Click `[S:...]` or `[M:...:pN]` pills in any AI reply to jump straight to the exact source or document page in the Side View.

### Reorder notebook pages or save a copy

Open a handwritten notebook and expand **Notebook pages** on the desktop or iPad. You can insert a page before the current one, move it up or down, or remove it. **Recently removed** restores a page and its ink without affecting the other pages. Page-linked flashcards are hidden while a page is removed and return when you restore it.

Use **Save notebook PDF** for the visible pages, with vector handwriting and PDF notes. It stays on your device. This feature does not modify or export annotations onto imported PDFs. If ink from an older offline session cannot safely be matched to a page after a reorder, the iPad keeps it off the page and offers **Save recovery copy** rather than placing it on the wrong page.

## 3. Pair an iPad, Tablet, or Phone with HTTPS or Local Wi-Fi

Use your iPad or tablet as a fullscreen **Apple Pencil** companion — or your phone for **Today, Courses, Cards, and Ask** — synced live over your local Wi-Fi with no App Store, Mac, or Apple Developer account required.

For security, Hayzen stays loopback-only (`127.0.0.1`) until you turn on pairing. To connect your phone or iPad:

1. Sign in to Tailscale on both devices or [configure your own certificate](../operations/02_companion-tls.md). If you already use Wi-Fi pairing, your link keeps working. Sync drafts on every device before switching to HTTPS, then pair again.
2. Open **Settings → iPad & Mobile → Show QR code** on your computer. Confirm the Tailscale name that will appear in public certificate logs. If you cannot use Tailscale, choose **Use Wi-Fi instead** on a trusted private network. Others on that network can read your code and data over HTTP. If your computer’s firewall asks, allow Hayzen on private networks.
3. Point your phone or iPad's **Camera** app at the QR code and open the link — it pairs automatically with a 5-minute single-use code.
4. On iPhone or iPad, Safari asks you to tap **Share → Add to Home Screen** (on Android, use your browser menu → **Add to Home screen**). Open Hayzen from your Home Screen: it runs full screen and stays paired.
5. On phones, use **Today**, **Courses**, **Cards**, and **Ask** (pending Inbox approvals stay desktop-only). On iPads and tablets, write on lecture PDFs with **Apple Pencil** (a finger scrolls and pinches to zoom; tap the hand button to write with a finger instead).
6. Take notes in **notebooks**: open the library, pick your class and tap **+** for a new notebook (lined, grid, dotted or blank paper). Add pages at the end of a notebook, and group notebooks into folders per class.
7. Tap the **side by side** button to put the lecture on the left and your notes on the right. Drag the bar between them to resize.
8. Turn on **Follow** in the desktop Side View to keep it on the same page and spot as the iPad; with two sides open, pick **Left**, **Right** or **Both**. The other way round, tap the computer button on the iPad to open whatever the desktop has open.
9. Pick the **lasso**, circle part of a slide or your own handwriting, and ask about it. The answer appears on the iPad and the conversation is saved in Ask Hayzen on your computer. On the desktop, **Ask about an area** does the same from the viewer.

Paired devices only receive scoped study access (Today, courses, materials, notebooks, annotations, flashcards, and Ask Hayzen — never AI keys, university cookies, MCP, or grade edits). Your other chats stay on your computer unless you turn on **Show your chats on your phone** in **Settings → iPad & Mobile**. Then every paired device can read and continue all of them while it is connected, though only the phone screen lists them for now. Questions asked from a phone or iPad use the AI provider set up on your computer. A shared chat goes on with the provider it last used, or with another one you set up if that one is turned off. You can toggle local Wi-Fi access off or revoke any paired device anytime in **Settings → iPad & Mobile**.

**An iPhone or iPad says “This Connection Is Not Secure”, or the page stays black?** With Tailscale, that is usually iCloud Private Relay, which can keep Safari from reaching your computer. Don't tap **Continue**. On the iPhone or iPad, open **Settings → Wi-Fi**, tap **ⓘ** next to your network and turn off **Limit IP Address Tracking**, then scan again. For mobile data, the same switch is under **Settings → Cellular**, in your number's settings. Websites can then see your IP address on that network.

### Use Hayzen with your computer off

Open the companion once while connected. Today, grades, deadlines, the iPad calendar and flashcards save automatically. The offline banner shows when the copy was saved. Use **Cards** on a phone or **Library → Flashcards** on iPad. Reviews sync in order when the computer comes back. Ask and university updates need a live connection.

On iPad, tap the pin beside a notebook or PDF in **Library**. Open it under **Available offline** to read or write. Each PDF can be up to 20 MiB, with 150 MiB for all pins. **New notebook** lets you choose a class and paper even offline. Reconnect to send your ink. If pages changed, use **Save recovery copy** to export the draft. Keep that file for reference. Anyone using this browser profile can read saved work. Sync first, then choose **Forget this device** to clear it.

On ordinary Wi-Fi, leave the tab open. To reopen offline or connect off campus, sign in to [Tailscale](https://tailscale.com/download) on both devices and enable [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https) for your network. On Linux, also run `sudo tailscale set --operator=$USER` once so Hayzen can request the certificate. It lets your account change Tailscale’s settings without a password. Your computer’s Tailscale name becomes public in certificate logs. In **Settings → iPad & Mobile**, select **Show QR code → Set up HTTPS & show QR**, then scan a fresh QR code. Open the new shortcut once while connected. The old Wi-Fi address has separate storage, so sync any drafts there before switching. Browser storage may be cleared if the device runs low on space.

## 4. Choose an AI Provider

Open **Settings → AI providers** and pick whichever option you prefer—you can also switch models right inside the chat composer:

- **Local subscriptions (no API key):** Use your existing **Claude Code (`claude`)**, **Antigravity / Gemini (`agy`)**, or **Codex (`codex`)** CLI login on your laptop. With Claude Code you can pick Sonnet, Opus, Haiku or Fable. On some plans, Fable uses [paid usage credits](https://code.claude.com/docs/en/model-config) instead of your plan’s limits, and Claude Code won’t ask first when Hayzen runs it. If Fable is refused, run `claude update`.
- **Sign in with ChatGPT:** Connect your plan without an API key. Requests use the plan’s eligible allowance, which can be shared with Codex, and may use credits if you allow them. Set an app limit in [ChatGPT → Settings → Usage](https://chatgpt.com/settings/usage).
- **Ollama (100% offline & free):** Run local models on your own machine (`http://127.0.0.1:11434`).
- **API keys:** Bring your own Anthropic, Google Gemini, OpenAI, OpenRouter, or Groq key (stored encrypted in your OS keychain/DPAPI).

**Want to preserve Codex usage?** Choose Google Gemini with an [AI Studio API key](https://aistudio.google.com/app/apikey), then select Gemini in Ask. An eligible [Gemini API free tier](https://ai.google.dev/gemini-api/docs/pricing) has separate limits and data-use terms. Don’t send personal, confidential or sensitive information on the unpaid tier. It is not the same as a Gemini or NotebookLM consumer subscription. For sensitive material, consider Ollama on your own computer; local model quality and speed depend on your hardware.

## 5. What You Can Ask Hayzen

- _"What's my exam schedule and where are my seat rows? Build a study plan around my classes."_
- _"What do I need on the COMP 3005 final to finish with an A?"_
- _"If I get two A's and two B+'s this term, what happens to my CGPA?"_
- _"Check my degree audit — what requirements and electives do I still need?"_
- _"Quiz me from the Lecture 7 PDF I just dropped in and create FSRS flashcards for the topics I miss."_
- _"Summarize the latest Brightspace announcements and propose any deadline updates to my Inbox."_

Every grade and CGPA number is calculated deterministically by code, every citation `[S:...]` links straight to the archived source, and every proposed edit lands in your **Inbox** for one-click Approve, Dismiss, or Undo.

### Draft future semesters

**Degree & Transcript → Graduation planner** lets you draft courses over future terms. For each course, enter the prerequisite rule from your academic calendar, or leave it unknown. Hayzen checks your earned transcript credits, then courses drafted in earlier terms (assuming you pass them). A course in the same term does not count, and an unknown rule is never treated as met. The preview ignores restrictions, waivers, seats and future GPA, never changes your enrollment, and resets when you leave the page.

## 6. Make It Yours

- **Themes.** Settings → Appearance has seven palettes (Hayzen, Paper, Grove, Ocean, Ember, Iris, Rosé), each in light and dark. Pick Light, Dark or System, then More contrast, a text size, and a 12- or 24-hour clock. The command palette (Ctrl/⌘+K) switches them too.
- **Theme gallery.** Below the palettes, Settings → Appearance → Themes has bigger looks: CRT Phosphor, Synthwave Sunset, Aero Glass, Pocket LCD, Ruled Notebook, Neo-Brutalist, ASCII Field and more. They ship with the app, so the gallery works offline. **Install** switches to a theme, **Remove** uninstalls it, and clicking any palette goes back to the stock look. **Import theme file…** (or dropping a `.hayzen-theme.json` file anywhere on the window) installs a theme someone shared; **Export** saves the one in use. Calm mode or More contrast turns a theme's textures and animations off and keeps its colours. To make your own, see [Make your own theme](themes.md); every theme is also downloadable from [hayzen.ca](https://hayzen.ca/#themes).
- **Notifications.** Settings → Notifications turns on native desktop notifications while Hayzen is open — covering upcoming deadlines (configurable lead times), exams (evening before and an hour ahead), classes, new grades and instructor feedback after a sync, plus an optional morning summary and quiet hours. Lock-screen safe by default: alerts show course code and title only (scores require opt-in, and feedback text is never included). Clicking an alert opens the relevant page in Hayzen; demo data never notifies.
- **Your calendar app.** Schedule & Exams → **Add to calendar** (or the command palette) exports an RFC 5545 `.ics` file with your weekly classes (including timezone/DST rules), upcoming exams and open deadlines. Import it into Google Calendar (Settings → Import & export), Apple Calendar or Outlook. Stable UIDs and revision numbers mean importing a newer file updates the same events instead of duplicating them.
- **Course discussions (Brightspace).** Open **Discussions** on a course page to read its topics and posts. They load when you open them, so you need to be online and signed in. Hayzen leaves out names, saves nothing, and never shares posts with Ask. To reply, use the link to Brightspace.
- **Hand-ins, availability windows & announcements.** For Brightspace assignments and quizzes, Hayzen reads whether you handed them in (and when) on every sync, so there is nothing to tick off. When a quiz or dropbox opens later, stays open for late submissions past its due date, or is closed, Today and the course page show that window right under the title. The ↗ button next to a deadline opens its Brightspace submit page. Course pages also show instructor feedback under each grade, recent course announcements (with the last 7 days surfaced on Today), and how many feedback items, discussion posts, and unattempted quizzes you have left.
- **Editing.** Click a task on Today to edit or delete it. On a course page, use the ⋯ next to an assessment to edit it, see its source, mark it excused, mark work Brightspace doesn't track as submitted, or delete one you added. When your lowest grade doesn't count, turn on **Dropped** while editing it; grades Brightspace dropped are marked for you. Your notes, excusals, dropped grades and course renames survive every sync. The pencil next to the course title changes its name, colour and instructor. Most of these show an **Undo** for a few seconds.
- **Keyboard.** Ctrl/⌘+1–6 jumps between pages, Ctrl/⌘+N starts a chat, Ctrl/⌘+, opens Settings, and Ctrl/⌘+/ lists every shortcut.

## 7. Privacy, Export & Wipe

- Your academic data is stored locally on your computer (`hayzen-data/`).
- **Usage statistics are your choice.** The updated desktop app sends nothing to the usage collector until you click **Share usage**. It asks again if you accepted an older notice. If you declined, sharing stays off. Reports cover university codes, sign-in and sync outcomes, whether results were empty, feature use, app version, OS, AI usage, timing, memory and crash or error categories. They exclude messages, files, grades and crash dumps. Random IDs count activity and affected installations each month. A separate ID measures setup and return visits through day 30 after opt-in. **Settings → Privacy** lets you see the queue or turn sharing off. Turning it off clears pending reports and IDs on this computer. Reports already received expire as described in the [privacy policy](https://analytics.hayzen.ca/privacy).
- Demo mode runs in a separate `demo.db` file and never touches your real semester.
- Open **Settings → Your data** at any time to **Export JSON** or **Wipe all data**.

### Keep an encrypted copy of academic records

The [academic snapshot CLI](academic-backups.md) encrypts a Hayzen JSON export and can check what is inside without modifying a workspace. This is not a full backup or a restore command.

## Something not working?

See [Troubleshooting](./troubleshooting.md), which also shows how your coding agent can investigate and draft a bug report for you.
