# API Reference

Base URL: `http://localhost:3000`. Request and response bodies are JSON unless noted.

## Authentication

Log in to get a session token, then send it on every request:

```
Authorization: Bearer <token>
```

Tokens last 8 hours (`SESSION_TTL`). A missing or expired token gives **401**; a logged-in user without the right role gets **403**.
A school account asking for another school's upload gets **404**, as if it didn't exist.

Errors always look like `{ "error": "message" }`. Upload validation errors also include `"details": ["Row 3: ...", ...]`.

| Who | Can |
|---|---|
| **admin** | Everything |
| **school** | Upload for its own school; see its own school, uploads, report data and PDFs |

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
- a session token for an admin or that upload's school, or
- `?token=…`: the signed link sent to the principal, valid for that one PDF for 7 days (`DOWNLOAD_LINK_TTL`).

### `POST /api/complete-upload`
Called by n8n after emailing the principal. It moves the upload from APPROVED to COMPLETED.
```json
{ "upload_id": 12, "callback_token": "<from the approval webhook>" }
```
- **401** if the token is missing, invalid or for another upload.
- **409** if the upload is not APPROVED.

---

## Logged in (admin or school)

### `GET /api/auth/me`
The current user.

### `GET /api/schools`
`{ "success": true, "schools": [{ "school_id", "school_name", "district" }] }`. School accounts get only their own school.

### `POST /api/upload`
`multipart/form-data`:
- `file`: `.xlsx` or `.xls`, up to 10 MB (`MAX_FILE_SIZE`).
- `school_id`: admins only. School accounts always upload for their own school.

The file is checked row by row (see the README for the rules). On success:
```json
{ "success": true, "upload_id": 12, "total_students": 40, "status": "PENDING", "warnings": [] }
```
On problems, **400**:
```json
{
  "error": "The file was not uploaded because it has problems. Please fix them and upload again.",
  "details": ["Row 3: roll number 1 in class 7 already appears in row 2."]
}
```

### `GET /api/uploads`
Uploads, newest first; school accounts get only their own. Each upload has:
- `upload_id`, `school_id`, `school_name`, `file_name`, `total_students`
- `status`: `PENDING` | `APPROVED` | `REJECTED` | `COMPLETED`
- `uploaded_by`, `uploaded_at`, `reviewed_by`, `reviewed_at`
- `notes`: the rejection reason, shown to the school
- `email_status`: `NOT_SENT` | `SENT` | `FAILED` | `SKIPPED`
- `email_error`, `email_attempted_at`

Times are UTC ISO strings (`2026-12-14T06:30:00Z`).

### `GET /api/upload/:id`
`{ "success": true, "upload": {…}, "students": [{ "student_name", "class", "roll_number", "response_data" }] }`

### `GET /api/report-data/:id`
The data the PDF is built from:
```json
{
  "success": true,
  "school_name": "…", "district": "…", "total_students": 40, "report_date": "14 Dec 2026",
  "subject_columns": ["Maths", "Science"],
  "identity_columns": ["student_name", "class", "roll_number"],
  "students": [{ "student_name": "…", "response_data": { "Maths": 40, … } }]
}
```
`subject_columns` lists the only columns that are averaged.

---

## Admin only

### `POST /api/approve-upload`
```json
{ "upload_id": 12, "status": "APPROVED", "notes": "optional, max 500 characters" }
```
- Only **PENDING** uploads can be approved or rejected; anything else gives **409**.
- **REJECTED**: `notes` is the reason the school sees.
- **APPROVED**: the PDF is generated first; if that fails, the upload stays PENDING. Then the report is handed to n8n to email:
  ```json
  { "success": true, "status": "APPROVED", "email_status": "SENT", "warning": null }
  ```
  If n8n is unreachable, `email_status` is `FAILED` (or `SKIPPED` when n8n isn't configured), and `warning` explains what happened.

### `POST /api/upload/:id/resend-email`
Retries the email for an **APPROVED** upload, with fresh links and tokens. Returns `email_status` and `warning` like an approval.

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
