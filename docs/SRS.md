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
- The admin uploads each school's answer sheet, named `<Assessment name>_<School code>_<Academic year>.xlsx` (e.g. `Sodhana 1_SCH001_2026-27.xlsx`). The system reads the school (by School ID or UDISE code), the test (by its answer key's name, ignoring case, spaces and punctuation) and the academic year from the file name; nothing is selected by hand. Several files can be uploaded at once. Before uploading, the system shows what each file name was matched to, stops files whose name does not match a school and a test (with the reason), and flags a school and test that already have an upload. The academic year is stored with the upload.
- A student whose answer sheet is completely blank is recorded as absent, not as 0.
- The system shall support drag-and-drop file uploads for Excel format (.xlsx, .xls).
- The system shall validate file format and size (Max 10MB).
- The system shall parse Excel data and store it in a relational database.

#### 3.2 Admin Dashboard
- The system shall display all pending, approved, rejected and delivered uploads.
- The system shall allow admins to view detailed student data for any specific upload, and preview its report card before approving.
- The system shall provide "Approve" and "Reject" actions for each pending submission.
- Before approval, the system shall check answer-key uploads for signs of a data problem (answers in the wrong column, an answer key that looks wrong, guessing, many blank answers, copied or one-letter sheets, scores below guessing level) and show them to the admin. An upload with a warning shall only be approved after the admin confirms it, and the confirmation shall be recorded.

#### 3.2a Delivery Status
- For a chosen test, the system shall list every school with its state (delivered, approved but not emailed, waiting for approval, not uploaded) and the date and time the report card was delivered.
- The list shall be searchable, filterable by state and downloadable as a CSV file.

#### 3.3 PDF Report Generation
- Upon approval, the system shall automatically generate the school report card, its guide "How to read your report card" and a detailed report for teachers (downloadable). For a test with one grade, the report card and the guide are emailed.
- For a test with several grades, the system shall also generate a one-page school summary and a report card per grade, and email the summary, the grade report cards and the guide (instead of one long report card). A subject teacher pack (one subject's page for every grade) and the whole card with every grade shall be downloadable.
- The school report card shall colour every score by one of four levels (below 40%, 40-59%, 60-79%, 80% and above) and always print the score or level beside the colour, and shall include:
    - Page 1 for the principal: school average, the gap to the NSF average for the same paper, students assessed and absent, students below 40%, key takeaways, actions for this month, the number of students at each level, and each subject with its gap to the NSF average (or, before there is one, to the school's overall average).
    - Since the last test: when the school has an earlier approved NSF test with another answer key, the change in each average since then, and the change in the gap to the NSF average where both tests have one.
    - A question map (share of students correct per question), the biggest learning gaps and strengths per subject (with the wrong answer many students chose where it points to a shared misunderstanding), and classes/sections side by side with the gap between them. An outcome is a strength, and a wrong answer a misunderstanding, only when it is clearly above guessing level for the number of students.
    - Students needing support: students below 40% overall, each with the 2-3 learning outcomes to work on first.
    - A page per subject for the subject teacher: every learning outcome weakest first, and the students below 40% in that subject with their topics.
    - For a test taken by grades 6, 7 and 8 (one answer key and one answer sheet, each with a sheet per grade), a school summary with a grade by subject table, followed by a section per grade; each student is marked with their own grade's questions.
    - A student list with subject scores and grades, overall score and grade, coloured by level.
- The detailed report for teachers shall include the plain-language findings, the standard deviation (spread) of scores, the number of students with each grade (O to D), a question-by-question page (% of students correct, with a guessing line), and a plain statement when the average is near or below guessing level.
- The explanations of each number shall be in the guide, not on the report card.
- The system shall use Puppeteer to render the PDFs from HTML templates (`simple.html`, `report.html`).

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
- **Grades (FDR / NSF scale)**: **O** 91–100% (Outstanding), **A+** 80–90% (Excellent), **A** 70–79% (Very good), **B+** 60–69% (Good), **B** 50–59% (Above average), **C+** 40–49% (Average), **C** 30–39% (Below average), **D** below 30% (Needs improvement), given on the whole-number % printed on the report.
- **Standard deviation**: sample SD (n − 1, as Excel's STDEV.S) of the overall score and of each subject score, among students who took the test.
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
