# n8n Setup

The backend calls two n8n webhooks. Each one has a workflow file in `n8n/`:

| Workflow file | Webhook path | What it does |
|---|---|---|
| `workflow-1-upload-notification.json` | `/webhook/new-upload` | Emails the NSF admin when a school uploads a file |
| `workflow-2-report-generation.json` | `/webhook/upload-approved` | Downloads the report PDF, emails it to the principal, then tells the backend the upload is COMPLETED |

(`workflow-2-report-generation.backup.json` is an older variant; use the main file.)

## 1. Install n8n

Use n8n.cloud, or run it yourself:

```bash
npx n8n          # or: docker run -it --rm -p 5678:5678 -v ~/.n8n:/home/node/.n8n n8nio/n8n
```

It runs on http://localhost:5678.

## 2. Import the workflows

In n8n: **Workflows → Import from File**, once for each JSON file above.

## 3. Connect the email accounts

- **Workflow 1, node "Email NSF Admin"** (SMTP): create an SMTP credential, e.g. Gmail with an [app password](https://myaccount.google.com/apppasswords).
- **Workflow 2, node "Email_Principal"** (Gmail): create a Gmail OAuth credential.
  The node sends to the principal's email, with the PDF attached and a download link in the message.

## 4. Point the backend at n8n

Open each workflow's webhook node and copy its **Production URL** into `backend/.env`:

```env
N8N_WEBHOOK_UPLOAD_NOTIFICATION=http://localhost:5678/webhook/new-upload
N8N_WEBHOOK_APPROVAL_TRIGGER=http://localhost:5678/webhook/upload-approved
```

Then **activate** both workflows (toggle at the top right) and restart the backend.

## 5. Check the addresses n8n uses to reach the backend

The backend tells n8n where to download the PDF and where to report completion, so nothing in the workflows is hard-coded:

- `pdf_url` is built from `PUBLIC_BASE_URL`. The principal also clicks this link, so it must work from outside your network.
- `callback_url` is built from `N8N_CALLBACK_BASE_URL`, falling back to `PUBLIC_BASE_URL`. Set `N8N_CALLBACK_BASE_URL` if n8n reaches the backend at a different (e.g. internal) address.

## What the backend sends to workflow 2

```json
{
  "upload_id": 12,
  "school_id": "SCH001",
  "school_name": "Green Valley High School",
  "principal_email": "principal@school.example",
  "district": "North District",
  "total_students": 40,
  "file_name": "class7.xlsx",
  "approved_at": "2026-12-14T06:30:00.000Z",
  "pdf_url": "https://reports.example.org/generated-reports/report_12.pdf?token=…",
  "pdf_name": "Report_Card_12.pdf",
  "callback_url": "https://reports.example.org/api/complete-upload",
  "callback_token": "…"
}
```

After emailing, the workflow must `POST` to `callback_url` with this body:

```json
{ "upload_id": 12, "callback_token": "<the callback_token it received>" }
```

The token works only for that upload and expires after 2 days (`CALLBACK_TTL`).

## When something fails

- If the webhook call fails or n8n answers with an error, the upload stays **APPROVED**. The admin panel then shows the email as **Failed**, with the reason on hover, and a **Retry email** button. The retry sends fresh links and tokens.
- n8n answers the webhook only after its workflow has finished, so a successful answer means the email step ran.

## Optional: check that calls really come from the backend

Set `N8N_WEBHOOK_SECRET` in `backend/.env`. The backend then sends it in an `X-Webhook-Secret` header.
In each webhook node, set **Authentication → Header Auth** with that header name and value. n8n will then refuse calls without it.
