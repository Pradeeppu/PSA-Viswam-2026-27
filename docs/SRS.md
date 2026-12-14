# Software Requirements Specification (SRS)
## Project: Automation of Report Card System

### 1. Introduction
#### 1.1 Purpose
The purpose of this document is to provide a detailed overview of the software requirements for the **Automation of Report Card System**. It describes the functional and non-functional requirements, system architecture, and technical specifications for the automated processing of student data and report delivery.

#### 1.2 Scope
The system is designed to streamline the assessment reporting process for the NorthSouth Foundation (NSF). NSF admins upload each school's student answers for a test, preview and approve the result, and the system generates a school report card (PDF) and emails it to the principal. A delivery status page shows which schools have received their report card, and when. Schools do not upload.

---

### 2. User Roles and Responsibilities
| Role | Responsibility |
| :--- | :--- |
| **NSF Admin** | Maintains schools and answer keys, uploads each school's answer sheet, previews and approves report cards, tracks delivery. |
| **School login (optional)** | Downloads its own school's approved report cards. Cannot upload. |
| **Principal** | Receives the school report card as a PDF by email. |
| **System Automation** | Handles PDF generation, database updates, and emails (Gmail). |

---

### 3. Functional Requirements
#### 3.1 Tests, Schools & Data Upload (admin only)
- Each test has an answer key of 60 questions: 20 each for Math, Science and English (a key with a different shape is saved with a warning).
- Admins keep a list of schools with their details: School ID, school name, UDISE code, contact name, contact number, email ID (where the report card is sent) and district. They can add and edit schools one by one, or download the list as Excel, edit it and import it again (all rows checked first; nothing saved if any row is wrong).
- A UDISE code must be 11 digits and can belong to one school only; a contact number must have 10–13 digits.
- The admin selects the school and the test from dropdown menus, and uploads that school's answer sheet.
- A student whose answer sheet is completely blank is recorded as absent, not as 0.
- The system shall support drag-and-drop file uploads for Excel format (.xlsx, .xls).
- The system shall validate file format and size (Max 10MB).
- The system shall parse Excel data and store it in a relational database.

#### 3.2 Admin Dashboard
- The system shall display all pending, approved, rejected and delivered uploads.
- The system shall allow admins to view detailed student data for any specific upload, and preview its report card before approving.
- The system shall provide "Approve" and "Reject" actions for each pending submission.

#### 3.2a Delivery Status
- For a chosen test, the system shall list every school with its state (delivered, approved but not emailed, waiting for approval, not uploaded) and the date and time the report card was delivered.
- The list shall be searchable, filterable by state and downloadable as a CSV file.

#### 3.3 PDF Report Generation
- Upon approval, the system shall automatically generate a comprehensive PDF report card.
- The report shall include:
    - An overview: school average, median, students assessed and absent, the NSF average for the same test, plain-language findings, the spread of students across performance bands, and each subject's average with its best and weakest question.
    - Strengths and focus areas (with the most common wrong answer where it points to a shared misunderstanding), and a comparison of classes/sections.
    - A skill-by-skill page for every question (% of students correct).
    - A student list with subject scores, overall score and band.
- The system shall use Puppeteer to render the report from a dynamic HTML template (`report.html`).

#### 3.4 Automated Workflow (email)
- The system shall send the final report as an attachment to the principal upon approval, and mark the upload COMPLETED once it has been sent.
- Emails are sent by the backend through Gmail (SMTP with an app password). If sending fails, the admin is told why and can retry.

---

### 4. Technical Stack
| Component | Technology |
| :--- | :--- |
| **Frontend** | React, Vite, plain CSS (NSF green palette) |
| **Backend** | Node.js, Express.js |
| **Database** | SQLite3 (Local) / MySQL (Production) |
| **PDF Engine** | Puppeteer (Headless Chrome) |
| **Email** | Gmail via Nodemailer (SMTP, app password) |

---

### 5. Data Requirements
#### 5.1 Database Schema
- **Schools**: `school_id`, `school_name`, `udise_code` (unique), `contact_name`, `phone`, `principal_email`, `district`.
- **Uploads**: `upload_id`, `school_id`, `status` (PENDING/APPROVED/REJECTED/COMPLETED), `file_path`.
- **Students**: `student_id`, `upload_id`, `student_name`, `class`, `roll_number`, `response_data` (JSON).

#### 5.2 Formulas & Calculations
- **Student score** per subject: marks for correct answers ÷ marks available × 100; overall the same across all subjects.
- **Average** (school, subject, class): mean of the scores of students who took the test (absent students excluded). The **median** is shown next to it.
- **Performance bands** (instead of letter grades): **Advanced** ≥ 75%, **Proficient** 50–74%, **Developing** 35–49%, **Beginning** < 35%.
- **% correct** per question: students who chose a correct option ÷ students who took the test.
- **NSF average**: the mean of the school averages of all schools whose results for the same test are approved (each school counted once), shown only when at least 3 schools are included. Schools are not ranked.
- **Shared misunderstanding**: one wrong option chosen by more students than the correct one, and by at least 30%.

---

### 6. Non-Functional Requirements
- **Security**: Admin panel access and data uploads must be protected. Email is sent through Gmail SMTP with an app password kept in the server settings.
- **Reliability**: Workflows include error handling and automatic retry mechanisms.
- **Performance**: PDF generation must complete within 60 seconds; the mail server connection times out after 20 seconds.
- **Maintainability**: Modular script structure for PDF generation and template-based HTML reports.

---

### 7. External Interface Requirements
- **Hardware**: Standard x64 server (Local or Cloud).
- **Software**: Browser (Chrome/Edge/Firefox), Node.js environment.
- **Communication**: HTTPS for API requests, SMTP over TLS for email.
