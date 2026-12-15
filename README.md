# School Assessment Results & School Report Cards

NSF admins add an **answer key** for each test (60 questions: 20 each for Math, Science and English). For each school,
an admin downloads the test's answer sheet, enters the option each student chose (A/B/C/D) and uploads it; the server
marks every answer against the key. The admin previews the school's report card and approves it, and the server emails
the PDF report card to the principal through Gmail. The **Delivery status** page shows which schools have received
their report card, and on which date. Schools do not upload; a school login can only download its own approved report
cards.

```
Admin adds the answer key for a test
Admin downloads the answer sheet → fills it in → names it Test_School code_Year.xlsx → uploads → checked and marked → PENDING
                                                         │
Admin previews the report card ── reject (with a note) → REJECTED
        │
        └─ approve → PDF report card → APPROVED → emailed to the principal (Gmail) → COMPLETED (delivered, dated)
```

## What's in the repository

| Folder | What it is |
|---|---|
| `backend/` | Node/Express API, SQLite database, PDF generation (Puppeteer), upload checks |
| `backend/report-template/` | The pages rendered into PDFs: `simple.html` (the report card and its guide), `report.html` (the detailed report for teachers) |
| `backend/report-stats.js` | The numbers on the report card (see "The school report card" below) |
| `frontend/` | React app: delivery status, upload, review, answer keys; a read-only report list for school logins |
| `templates/` | The Excel templates to share: the answer key template, and a sample answer sheet |
| `database/` | Schema for MySQL/PostgreSQL (the backend itself uses SQLite) |
| `report card/Viswam/` | A separate design prototype of a richer report card; not wired into the app |

## Running it locally

Needs **Node.js 20 or newer** (`node --version`).

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env        # Windows: copy .env.example .env
```

Edit `backend/.env` and set at least:

- `JWT_SECRET`: a long random secret. Generate one with
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: the first admin login, created when the server starts if no admin exists. The password must be at least 12 characters. Remove it from `.env` afterwards.

Then start the server:

```bash
npm start                  # or: npm run dev   (restarts on changes)
```

It runs on http://localhost:3000 and creates `backend/database.sqlite` with three sample schools (SCH001 to SCH003).

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and log in as the admin.

### 3. Schools and school accounts

The **Schools** page keeps each school's details: School ID, school name, UDISE code (11 digits), contact name,
contact number, email ID and district. The report card is emailed to the email ID.

- *Add school* adds one; the pencil on a row edits it (also on Delivery status).
- For many schools at once: *Download Excel list* gives every school in an Excel file. Add or change rows and use
  *Import from Excel*. Rows are matched on School ID: an existing ID updates that school, a new one adds a school.
  If any row has a problem, nothing is saved and the page lists the rows to fix.
- A UDISE code can belong to one school only. School ID, name and email ID are required; the rest is optional.

School logins are optional. One can only see and download its own school's report cards (with the guide and the detailed
report for teachers), once approved:

```bash
cd backend
node scripts/create-user.js school greenvalley SCH001     # asks for a password (12+ characters)
node scripts/create-user.js admin  another-admin
```

Admins can also create accounts through `POST /api/users` (see [docs/API.md](docs/API.md)).

### 4. Email (Gmail)

The backend sends the report card itself, through a Gmail or Google Workspace account (free; Gmail allows about 500
emails a day, Workspace 2,000): to the school's principal when an upload is approved, with the PDF attached. Once it has
gone, the upload is **COMPLETED** and the Delivery status page shows the date and time it was delivered.

To set it up:

1. Use the Google account the emails should come from (best: a shared one such as reports@ your organisation, not a
   personal one).
2. Turn on 2-Step Verification for it: https://myaccount.google.com/security
3. Create an app password at https://myaccount.google.com/apppasswords (name it "School Reports"). Google shows 16
   letters; copy them. On a Workspace account, an administrator may need to allow app passwords first.
4. In `backend/.env`:
   ```
   SMTP_USER=reports@your-domain.org
   SMTP_PASS=abcd efgh ijkl mnop
   ADMIN_EMAIL=the-admin@your-domain.org     # where the test email goes by default
   ```
5. Check it: `cd backend` then `npm run email:test -- you@your-domain.org`. Restart the backend so it picks up the settings.

Without these settings everything else still works: approvals succeed, and the admin panel shows the email as
"Not sent (email off)", with a **Retry email** button. If Gmail refuses a message (wrong app password, no internet),
the admin sees why and can retry. To use another provider instead of Gmail, also set `SMTP_HOST` and `SMTP_PORT`.

The principal's email can also carry a download link, valid for 7 days. It is only added when `PUBLIC_BASE_URL` is a
public address, since a `localhost` link would not work for the principal.

## Excel templates

Both templates are built by the server, so they always match the current code. You can download them from the site, or
share the copies in `templates/` (re-create them with `node backend/scripts/export-templates.js`).

| Template | Who fills it in | Where to get it |
|---|---|---|
| **Answer key** (`templates/NSF answer key template.xlsx`) | NSF admin, once per test | **Answer keys** page → *Answer key template* |
| **Answer sheet** for one test | NSF admin, once per school | **Upload** page → *Blank answer sheet* → choose the test → *Download* (or **Answer keys** page → *Answer sheet*) |

**Answer key**: one sheet per grade ("Grade 6", "Grade 7", "Grade 8"; the sheet name gives the grade), with one row per
question: `Question ID` (e.g. M1), `Subject`, `Learning outcome` (what the question tests, e.g. "Division of decimal
numbers"; questions testing the same outcome share the same text; "Skill / question" is read the same way),
`Correct answer` (A–E; several accepted answers as `B/C`) and `Marks` (default 1). Grades 6, 7 and 8 sit different
papers, and each grade may reuse the same Question IDs. Delete the sheets of grades that do not take the test.
The answer sheet downloaded for the key has the same grade sheets, each with that grade's questions: students go on the
sheet of their grade, and are marked with their own grade's questions. CLASS can hold the section (6-A) or stay empty;
a class of another grade on a sheet (7-A on "Grade 6") is refused. Instead of grade sheets, a key can also be one sheet
with a `Grade` column, and then the grade comes from the `CLASS` column of the answer sheet ("7", "7-A", "VII" and
"Grade 7" all mean grade 7). A key with no grades applies to every student.
Every grade sheet comes pre-filled with the Grade 7 sample questions (60 rows, 20 per subject; the learning outcomes for
questions 16–20 are left for you to write); change them to each grade's paper. A key that does not have 20 questions per subject is saved with a warning. Upload it on the **Answer keys** page with a test name. A key is refused,
with a list of rows to fix, if a Question ID is empty or repeated, a subject or correct answer is missing, an answer is not
A–E, or marks are not a positive number. A key that has marked uploads cannot be deleted until those uploads are.

**Answer sheet** (one sheet per grade, or "Student Data" for a key without grades): `ROLL NO`, `NAME`, `CLASS`, then one
column per question code in row 1; students start on row 2. The learning outcomes are only in the answer key (an older
sheet with a "Skill" row 2 is still read). Pick the option each student chose from a dropdown (A–D, or A–E if the key uses E) and leave a cell empty if
the question was not answered.

**File name**: name each filled answer sheet `<Assessment name>_<School code>_<Academic year>.xlsx`, for example
`Sodhana 1_SCH001_2026-27.xlsx`. The upload reads the school and the test from the name, so nothing is chosen by hand:
the assessment name must match the test's name on the Answer keys page (case, spaces and punctuation are ignored, so
`Sodhana1` works too), the school code is the school's ID or its UDISE code, and the year is written like `2026-27`.
Several files can be dropped at once; each shows the school, test and year it was matched to before it is uploaded, a
file whose name does not match is stopped with the reason, and a file for a school and test that already has an upload
is flagged (`backend/upload-name.js`).

On upload the server marks it: each student gets `<Subject> %` per subject, `% Score`
overall, and 100 (right) or 0 (wrong) per question, so the report's average for a question is the % of students who got it
right. The chosen options are stored too. An answer sheet is also refused if a question column is missing or a cell holds
something other than an option letter. A student with no answers at all was absent: accepted with a warning, and left out
of every average on the report card rather than counted as 0.

## The school report card

`backend/report-stats.js` works out the numbers; `backend/report-template/` draws three PDFs per upload:

- **School report card** (`simple.html`), emailed to the principal. Every score is coloured by one of four levels, with
  the level or score printed beside the colour so it also reads in black and white: Needs support (below 40%, red),
  Developing (40–59%, amber), On track (60–79%, blue), Strong (80% and above, green).
  1. **Page 1, for the principal**: key numbers (average, the gap to the NSF average for the same paper, students
     assessed, students below 40%), key takeaways, **actions for this month**, how many students are at each level, and
     each subject with its gap to the NSF average. When the school has an earlier approved NSF test, each average also
     shows the change **since the last test**, and the takeaways say how the gap to the NSF average changed.
  2. **Questions and learning outcomes**: a question map (one coloured cell per question), the biggest learning gaps and
     strengths per subject (with the wrong answer many students chose, where it points to a shared misunderstanding),
     and classes/sections side by side with the gap between the highest and lowest.
  3. **Students needing support**: students below 40% overall, with the learning outcomes each should work on first.
  4. **A page per subject for the subject teacher**: every learning outcome weakest first, and the students below 40% in
     that subject with their topics.
  5. **Student results**: every student's scores, coloured by level.

  With a key for several grades (such as 6, 7 and 8), the card is split so each part goes to the people who use it:
  - **School summary** (`?view=summary`, 1 page), emailed to the principal: page 1 for the whole school, with a
    grade × subject table.
  - **A report card per grade** (`?view=grade&grade=7`), emailed with the summary: the pages above for that grade
    alone, to share with its teachers.
  - **Subject teacher packs** (`?view=subject&subject=Math`): one subject's page for every grade, for a teacher who
    teaches it in several grades. Downloaded from the app (made on first download), not emailed.
  - **All grades in one PDF** (no view), downloaded from the app and linked from the email.
- **How to read your report card** (`simple.html?view=guide`), emailed with it: what each part, colour and number means.
  Admins and schools download any of these from the **PDFs** list next to each report.
- **Detailed report for teachers** (`report.html`): the longer version, with every question in a table, a 25% guessing
  line and the spread of scores. Admins and the school download it from the app.

How results are presented, so that low marks are shown fairly and usefully, never hidden or inflated:

- **Absent students are left out** of averages (a blank answer sheet is not a score of 0), and counted separately.
- **Grades on the FDR / NSF scale**: O 91–100% (Outstanding), A+ 80–90% (Excellent), A 70–79% (Very good), B+ 60–69% (Good), B 50–59% (Above average), C+ 40–49% (Average), C 30–39% (Below average), D below 30% (Needs improvement). A grade is given on the whole-number % printed on the report, so the printed % and grade always agree. Grades are fixed score ranges, not pass or fail.
- **Standard deviation (spread)**: shown for the school and for each subject (sample SD, the same as Excel's STDEV.S). The report says so in words when scores are widely spread (SD 20 points or more: teach at more than one level) or close together (10 or less).
- **OMR / FDR answer sheets** are read as they come from the scanner: subject names on row 1 and headings on row 2, a "Student Id" column as the roll number, a paper code column (ignored), and answers with two or more options marked ("BD"), which are counted as wrong with a warning.
- **Median next to the average**: a few very low scores pull the average down; the median shows the typical student.
- **Compared with other NSF schools on the same test**, because 40% means more on a hard test. Shown only when at
  least 3 schools' results are approved (so no single school's score can be worked out from it), each school counted
  once. Schools are never ranked.
- **Strengths first**, then focus areas. With four options guessing gives about 25%, so a question is only called a
  strength, and a wrong answer a shared misunderstanding, when it is clearly further above guessing than luck would take
  it (the threshold depends on how many students took the test). A subject or section is called the highest only when
  it leads the next by 5 points or more.
- **Near or below guessing level**, the report says so plainly and presents the results as a baseline for measuring
  growth. Where many answers are blank, it gives the share right among the questions students answered.

### Very low scores and data checks

Very low scores are often a data problem rather than a learning problem. Before an answer-key upload is approved, the
admin sees **data checks**: answers typed one column out of place, a key that looks wrong for many questions, answers
that look like guessing, many blank answers, copied sheets, sheets that are nearly all one letter, and scores below what
guessing would give (`backend/data-checks.js`). An upload with a warning can only be approved after the admin confirms
the data is right; the confirmation is kept in the upload's notes.

[docs/LOW-SCORES.md](docs/LOW-SCORES.md) shows how six worst cases (every student at 25% or below) come out, and lists
the risks to check before such a report is sent. Sample files for all of them are in
[samples/low-scores](samples/low-scores).

Files that already contain scores (no test chosen) are still accepted through the API, as before.

### Student sheet rules (both kinds of upload)

A sheet named "Student Data" is read if there is one, otherwise the first sheet. Row 1 holds the column names. Column names are matched loosely, so `ROLL NO`, `Roll No.` and `roll_number` are all accepted.

| Column | Accepted names | Required |
|---|---|---|
| Student name | `student_name`, `name`, `student name` | name **or** roll number |
| Roll number | `roll_number`, `roll no`, `roll`, `rollno` | name **or** roll number |
| Class | `class`, `grade`, `std`, `standard` | no |
| School | `school_id`, `school code` | no; if present it must match the school |
| Scores | any other column with numbers | at least one, for the report summary |

An upload is **rejected, with a list of the rows to fix**, if:

- a row has neither a name nor a roll number,
- a roll number appears twice in the same class,
- a row's `school_id` is a different school,
- a score is negative (score files),
- or the file has more than 5000 rows.

A row whose roll number says `Question ID` or `Skill` is treated as a header-description row and skipped, and so are rows where every cell is empty (such as template rows below the last student).

Only score columns are averaged in the report. Name, roll number, class, ID, serial-number and remarks columns never are.

## Tests

```bash
cd backend
npm test
```

The tests run the real server against a temporary database, with a fake mail server, so no real email is sent.
They cover logins and roles, keeping schools' data apart, upload checks, answer-key marking, the report card numbers, PDF generation, adding schools, the delivery status, and the emails (including a wrong password and retrying). They take about 10 seconds.

## Deploying

- Put the backend behind HTTPS (e.g. nginx), and set `TRUST_PROXY=1` so rate limits see real client IPs.
- Set `PUBLIC_BASE_URL` to the backend's public address; the PDF link in the principal's email uses it.
- Some hosts block outgoing mail ports (465/587). Check that yours allows them, or the emails will fail with "Could not reach the mail server".
- If the frontend is hosted separately (e.g. Vercel, using the root `vercel.json`), build it with
  `VITE_API_BASE_URL=https://your-backend.example.org`, and set the backend's `FRONTEND_URL` to the frontend's address (for CORS).
- Only set `PUPPETEER_NO_SANDBOX=true` if Chrome cannot start in your Linux container.
- Back up `backend/database.sqlite`, `backend/uploads/` and `backend/n8n_files/` (the generated PDFs).

## Security model

- **Logins:** passwords are stored as scrypt hashes, and sessions are signed tokens (8 hours by default). Each browser tab keeps its own session, which ends when the tab closes. Login attempts are limited to 10 per 15 minutes.
- **Roles:** admins see everything; school accounts see only their own school. The server enforces this on every request.
- **Report PDFs** are available only to a logged-in admin, to that school, or through the signed link in the principal's email. That link works for one PDF only and expires after 7 days.
- **Emails** are built from data in the database, with every value shown as text. The Gmail app password stays in `backend/.env` and is never sent to the browser.
- **Uploaded data** is shown as text in reports and never run as code. A Content-Security-Policy blocks scripts as a second safeguard, and the PDF renderer cannot reach other sites.
