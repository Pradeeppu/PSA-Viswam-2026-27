# API Reference

Base URL: `http://localhost:3000`. Request and response bodies are JSON unless noted.

## Authentication

Log in to get a session token, then send it on every request:

```
Authorization: Bearer <token>
```

Tokens last 8 hours (`SESSION_TTL`). A missing or expired token gives **401**; a logged-in user without the right role gets **403**.
A school account asking for another school's upload, or one of its own that is not approved yet, gets **404**, as if it
didn't exist.

Errors always look like `{ "error": "message" }`. Upload validation errors also include `"details": ["Row 3: ...", ...]`.

| Who | Can |
|---|---|
| **admin** | Everything |
| **school** | See its own school and its own **approved** uploads, report data and PDFs. Schools do not upload. |

---

## Public

### `GET /api/health`
`{ "status": "ok", "message": "Server is running" }`

### `POST /api/auth/login`
Limited to 10 attempts per 15 minutes per IP.

```json
{ "username": "greenvalley", "password": "..." }
```
→
```json
{
  "success": true,
  "token": "eyJ...",
  "user": { "username": "greenvalley", "role": "school", "school_id": "SCH001", "school_name": "Green Valley High School" }
}
```

### `GET /generated-reports/report_<id>.pdf`
Downloads a report PDF. You need one of:
- a session token for an admin, or for that upload's school once the upload is approved, or
- `?token=…`: the signed link sent to the principal, valid for that one PDF for 7 days (`DOWNLOAD_LINK_TTL`).

### `GET /generated-reports/guide_<id>.pdf`
Downloads the guide "How to read your report card" for an upload, with the same access rules as the
report. The guide holds every explanation (average, median, SD, grades, guessing level), so the report
card itself shows only results. It is made with the report (on preview and on approval) and emailed to
the principal as a second attachment. For a report made before guides existed, it is made on first download.

---

## Logged in (admin or school)

### `GET /api/auth/me`
The current user.

### `GET /api/schools`
`{ "success": true, "schools": [{ "school_id", "school_name", "district" }] }`. School accounts get only their own school;
admins also get `udise_code`, `contact_name`, `phone` (the contact number), `principal_email`, `created_at` and `updated_at`.

### `GET /api/uploads`
Uploads, newest first; school accounts get only their own approved (`APPROVED`/`COMPLETED`) ones. Each upload has:
- `upload_id`, `school_id`, `school_name`, `file_name`, `total_students`
- `status`: `PENDING` | `APPROVED` | `REJECTED` | `COMPLETED`
- `uploaded_by`, `uploaded_at`, `reviewed_by`, `reviewed_at`
- `notes`: the rejection reason
- `key_id`, `key_name`: the test the upload was marked with (null for score files)
- `email_status`: `NOT_SENT` | `SENT` | `FAILED` | `SKIPPED`
- `email_error`, `email_attempted_at`
- `delivered_at`: when the report card was emailed to the principal (null until then)

Times are UTC ISO strings (`2026-12-14T06:30:00Z`).

### `GET /api/upload/:id`
`{ "success": true, "upload": {…}, "students": [{ "student_name", "class", "roll_number", "response_data" }] }`.
For admins, an answer-key upload also has `data_checks` (as in `POST /api/upload`).

### `GET /api/report-data/:id`
The numbers the report card is built from, worked out by `backend/report-stats.js`: `{ "success": true, "report": {…} }`.
The `report` holds `school`, `test`, `participation` (`listed`, `assessed`, `absent`), `overall` (`mean`, `median`,
`sd`, `highest`, `band` (the grade key, e.g. `b_plus`), and the count per grade in `bands`, each with `grade`, `name`, `range`, `min`), `subjects` (average, median, `sd`, grade, NSF average, best and weakest question),
`questions` (% correct, % blank, the most chosen wrong answer, `strength`/`focus` tag, `misunderstood`), `strengths`,
`focus`, `classes`, `benchmark` (null unless at least 3 schools' results for the test are approved), `findings`
(sentences for the first page) and `students` (sorted by class and roll number; absent students have `absent: true`
and no scores). For score files without a test, only the subject averages, bands and students are filled in.

### `GET /api/answer-keys`
The tests, newest first:
`{ "answer_keys": [{ "key_id", "name", "class_name", "question_count", "subjects": ["Math", …], "uploaded_at" }] }`.
Admins also get `questions` (with correct answers), `upload_count`, `file_name` and `uploaded_by`.

### `GET /api/answer-keys/:id/template`
The answer sheet for that test (`.xlsx`), built from the key. It contains the question codes and skills, never the
correct answers.

---

## Admin only

### `POST /api/upload`
`multipart/form-data`:
- `file`: `.xlsx` or `.xls`, up to 10 MB (`MAX_FILE_SIZE`).
- `school_id`: the school the answers are for (required).
- `key_id`: the test (answer key) the file answers. The file then holds option letters and is marked with the key.
  Without it, the file must already contain scores.

The file is checked row by row (see the README for the rules). On success:
```json
{ "success": true, "message": "Uploaded 40 students for Green Valley High School", "upload_id": 12, "total_students": 40, "status": "PENDING", "warnings": [], "data_checks": [] }
```
`data_checks` (answer-key uploads): signs that the data rather than the students explains the scores, each
`{ "code", "level": "warning" | "info", "title", "detail", "items"? }`. Codes: `shifted`, `majority_wrong`, `guessing`,
`blanks`, `duplicates`, `one_letter`, `below_chance` (see `backend/data-checks.js` and docs/LOW-SCORES.md).
On problems, **400**:
```json
{
  "error": "The file was not uploaded because it has problems. Please fix them and upload again.",
  "details": ["Row 3: roll number 1 in class 7 already appears in row 2."]
}
```

### `POST /api/schools`
```json
{
  "school_id": "SCH004", "school_name": "Lakeview School", "principal_email": "principal@example.org",
  "udise_code": "36123456789", "contact_name": "K. Lakshmi", "phone": "98765 43210", "district": "Hyderabad"
}
```
The ID is 2–20 letters, numbers, dashes or underscores (stored in capitals). `udise_code`, `contact_name`, `phone` and
`district` are optional. A UDISE code is 11 digits (spaces are dropped); a contact number has 10–13 digits and may use
`+ - ( )` and spaces. **400** with `details` if a field is wrong, **409** if the ID is taken or the UDISE code belongs
to another school. → **201** `{ "success": true, "school": {…} }`

### `PUT /api/schools/:id`
The same fields without `school_id`: changes a school (the ID stays). An empty optional field is cleared. **404** if there
is no such school, **409** if the UDISE code belongs to another school.

### `GET /api/schools/excel` (admin)
Every school as an Excel file ("NSF schools list.xlsx"): a **Schools** sheet with the columns School ID, School name,
UDISE code, Contact name, Contact number, Email ID, District, and a "How to fill" sheet.

### `POST /api/schools/import` (admin)
Multipart form with `file`: that Excel file, edited. The **Schools** sheet is read (or the first sheet), with the
headings in row 1 (common variants such as "UDISE", "Mobile" or "Email" also work). Rows are matched on School ID: an
existing ID updates the school, a new one adds it. In an update, an empty UDISE code, contact name, contact number or
district keeps the saved value. All rows are checked first; if any has a problem nothing is saved: **400** with
`details` such as `"Row 4: The UDISE code must be exactly 11 digits."` → `{ "success": true, "created": 3, "updated": 27, "message" }`

### `GET /api/delivery-status?key_id=1`
One row per school for that test (leave out `key_id` to count any upload):
```json
{
  "success": true, "key_id": 1, "total": 30,
  "counts": { "DELIVERED": 12, "NOT_EMAILED": 1, "WAITING": 3, "NOT_UPLOADED": 14 },
  "schools": [{
    "school_id": "SCH001", "school_name": "…", "district": "…", "principal_email": "…",
    "state": "DELIVERED", "upload_id": 12, "test_name": "…", "total_students": 40,
    "uploaded_at": "…", "approved_at": "…", "delivered_at": "2026-12-14T06:30:00Z",
    "email_status": "SENT", "email_error": null, "newer_waiting": false, "last_rejected_at": null
  }]
}
```
`state` is `DELIVERED` (report card emailed), `NOT_EMAILED` (approved, email failed or off), `WAITING` (uploaded, not
yet approved) or `NOT_UPLOADED`. Delivered schools come first, most recent first.

### `POST /api/upload/:id/preview`
Makes the report card PDF for a **PENDING** upload so it can be checked before approval; then download it from
`/generated-reports/report_<id>.pdf`. **409** for uploads that are no longer pending.

### `GET /api/templates/answer-key`
The answer key template (`.xlsx`).

### `POST /api/answer-keys`
`multipart/form-data`: `file` (the filled answer key), `name` (test name, required, max 100), `class_name` (optional).
Reads the "Answer Key" sheet (or the first sheet). On problems, **400** with `details` listing the rows to fix.
On success, `{ "success": true, "answer_key": {…} }`. The uploaded file is not kept.

### `GET /api/answer-keys/:id`
One key with its questions and correct answers.

### `DELETE /api/answer-keys/:id`
Deletes a key. **409** if uploads were marked with it.

### `POST /api/approve-upload`
```json
{ "upload_id": 12, "status": "APPROVED", "notes": "optional, max 500 characters" }
```
- Only **PENDING** uploads can be approved or rejected; anything else gives **409**.
- An answer-key upload whose data checks include a **warning** is not approved unless the body has
  `"accept_data_warnings": true`: otherwise **409** `{ "error", "code": "DATA_WARNINGS", "details": [warning titles] }`.
  When accepted, "Approved despite data warnings: …" is added to the upload's notes.
- **REJECTED**: `notes` is the reason, kept with the upload.
- **APPROVED**: the PDF is generated first; if that fails, the upload stays PENDING. Then the PDF is emailed to the
  principal, and once the email has gone the upload becomes **COMPLETED**:
  ```json
  { "success": true, "status": "COMPLETED", "email_status": "SENT", "warning": null }
  ```
  If the email fails, the upload stays `APPROVED` with `email_status` `FAILED` (or `SKIPPED` when email isn't set up), and
  `warning` says why (for example, Gmail refused the app password).

### `POST /api/upload/:id/resend-email`
Retries the email for an **APPROVED** upload. Returns `email_status` and `warning` like an approval; **409** once it is COMPLETED.

### `DELETE /api/upload/:id`
Deletes the upload, its student rows, the Excel file and the PDF.

### `POST /api/uploads/bulk-delete`
`{ "upload_ids": [1, 2, 3] }` (1–500 ids).

### `GET /api/users`
Lists accounts (no password hashes).

### `POST /api/users`
```json
{ "username": "greenvalley", "password": "at least 12 characters", "role": "school", "school_id": "SCH001" }
```
`role` is `admin` or `school`; `school_id` is required for school accounts. A taken username gives **409**.
