# School Data Upload & Principal Report Cards

Schools upload their students' Excel results. An NSF admin reviews each upload and approves or rejects it.
On approval, the server generates a PDF report card, and an n8n workflow emails it to the school's principal.

```
School logs in → uploads Excel → checked row by row → PENDING
                                                         │
NSF admin reviews ──── reject (with a reason the school sees) → REJECTED
        │
        └─ approve → PDF generated → n8n emails principal → APPROVED → n8n confirms → COMPLETED
```

## What's in the repository

| Folder | What it is |
|---|---|
| `backend/` | Node/Express API, SQLite database, PDF generation (Puppeteer), upload checks |
| `backend/report-template/` | The page that is rendered into the PDF report |
| `frontend/` | React app: login, school upload page, admin panel |
| `n8n/` | n8n workflows: notify the admin of uploads, email the principal the report |
| `database/` | Schema for MySQL/PostgreSQL (the backend itself uses SQLite) |
| `templates/` | Example Excel file |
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

### 3. School accounts

Each school gets its own login, which can only see and upload for that school:

```bash
cd backend
node scripts/create-user.js school greenvalley SCH001     # asks for a password (12+ characters)
node scripts/create-user.js admin  another-admin
```

Admins can also create accounts through `POST /api/users` (see [docs/API.md](docs/API.md)).

### 4. n8n (emails)

Without n8n, everything works except emails: approvals succeed, and the admin panel shows the email as not sent, with a **Retry email** button.
To set up emails, see [docs/N8N_SETUP.md](docs/N8N_SETUP.md).

## Excel file format

The first sheet is read; row 1 holds the column names. Column names are matched loosely, so `ROLL NO`, `Roll No.` and `roll_number` are all accepted.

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
- a score is negative,
- or the file has more than 5000 rows.

A row whose roll number says `Question ID` is treated as a header-description row and skipped.

Only score columns are averaged in the report. Name, roll number, class, ID, serial-number and remarks columns never are.

## Tests

```bash
cd backend
npm test
```

The tests run the real server against a temporary database, with a fake n8n server.
They cover logins and roles, keeping schools' data apart, upload checks, PDF generation, the email/retry flow and the n8n callback. They take about 10 seconds.

## Deploying

- Put the backend behind HTTPS (e.g. nginx), and set `TRUST_PROXY=1` so rate limits see real client IPs.
- Set `PUBLIC_BASE_URL` to the backend's public address; the PDF link in the principal's email uses it.
- If the frontend is hosted separately (e.g. Vercel, using the root `vercel.json`), build it with
  `VITE_API_BASE_URL=https://your-backend.example.org`, and set the backend's `FRONTEND_URL` to the frontend's address (for CORS).
- Only set `PUPPETEER_NO_SANDBOX=true` if Chrome cannot start in your Linux container.
- Back up `backend/database.sqlite`, `backend/uploads/` and `backend/n8n_files/` (the generated PDFs).

## Security model

- **Logins:** passwords are stored as scrypt hashes, and sessions are signed tokens (8 hours by default). Each browser tab keeps its own session, which ends when the tab closes. Login attempts are limited to 10 per 15 minutes.
- **Roles:** admins see everything; school accounts see only their own school. The server enforces this on every request.
- **Report PDFs** are available only to a logged-in admin, to that school, or through the signed link in the principal's email. That link works for one PDF only and expires after 7 days.
- **n8n** can mark an upload COMPLETED only with the one-time token it was sent for that upload.
- **Uploaded data** is shown as text in reports and never run as code. A Content-Security-Policy blocks scripts as a second safeguard, and the PDF renderer cannot reach other sites.
