require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const xlsx = require('xlsx');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const { db, testConnection } = require('./db');
const auth = require('./auth');
const generatePDF = require('./scripts/generate-pdf');
const { validateRows, normalize, NAME_OR_ROLL } = require('./validate-upload');
const { parseAnswerKey, markAnswerSheet, subjectsOf } = require('./answer-key');
const { keyGrades, sheetGrade } = require('./grades');
const templates = require('./templates');
const mailer = require('./mailer');
const { buildReport } = require('./report-stats');
const { checkSchool, parseSchoolSheet, schoolsWorkbook } = require('./schools');
const { dataChecks } = require('./data-checks');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
const REPORTS_DIR = path.resolve(__dirname, process.env.REPORTS_DIR || 'n8n_files');
const UPLOAD_DIR = path.resolve(__dirname, process.env.UPLOAD_DIR || 'uploads');
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
// Uploads a school account can see: only once its report has been approved
const VISIBLE_TO_SCHOOLS = ['APPROVED', 'COMPLETED'];
const REPORT_TIMEZONE = process.env.REPORT_TIMEZONE || 'Asia/Kolkata';
const MAX_NOTES_LENGTH = 500;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(REPORTS_DIR, { recursive: true });

// Number of reverse proxies in front of the app (so rate limits see the real client IP)
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));

// ============================================
// Middleware
// ============================================

// Security headers, including a Content-Security-Policy that blocks inline scripts
// (upgrade-insecure-requests is off: the PDF generator talks to this server over plain http on loopback)
app.use(helmet({
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }
}));
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173', exposedHeaders: ['Content-Disposition'] }));
app.use(express.json({ limit: '100kb' }));
app.use(auth.attachUser);

app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: true, legacyHeaders: false }));
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(process.env.LOGIN_RATE_LIMIT) || 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please wait 15 minutes and try again.' }
});

// Report page used by the PDF generator. Contains no data itself; data needs a token.
app.use('/report-template', express.static(path.resolve(__dirname, 'report-template'), { index: false }));

// ============================================
// Upload handling
// ============================================

class HttpError extends Error {
    constructor(status, message, details = undefined) {
        super(message);
        this.status = status;
        this.details = details;
    }
}

const upload = multer({
    storage: multer.diskStorage({
        destination: UPLOAD_DIR,
        // Never use the client's file name on disk
        filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
    }),
    limits: {
        fileSize: parseInt(process.env.MAX_FILE_SIZE) || 10 * 1024 * 1024,
        files: 1
    },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (['.xlsx', '.xls'].includes(ext)) cb(null, true);
        else cb(new HttpError(400, 'Only Excel files (.xlsx, .xls) are allowed'));
    }
});

// Check the file's first bytes, not just its name: .xlsx is a ZIP, .xls an OLE2 document
function looksLikeExcel(filePath) {
    const fd = fs.openSync(filePath, 'r');
    try {
        const head = Buffer.alloc(4);
        fs.readSync(fd, head, 0, 4, 0);
        const zip = head.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
        const ole = head.equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
        return zip || ole;
    } finally {
        fs.closeSync(fd);
    }
}

// The row that holds the column names. Usually row 1, but OMR / FDR answer sheets put the
// subject names above the question numbers ("English" over 1-15), so their headings are on
// row 2: when row 1 has no student column and a row just below it does, that row is used.
function headerRowIndex(worksheet) {
    const top = xlsx.utils.sheet_to_json(worksheet, { header: 1, range: 0, defval: '' }).slice(0, 5);
    const hasStudentColumn = (row) => (row || []).some(cell => NAME_OR_ROLL.has(normalize(cell)));
    if (!top.length || hasStudentColumn(top[0])) return 0;
    const found = top.findIndex(hasStudentColumn);
    return found > 0 ? found : 0;
}

// The rows of one sheet, plus its column names (including columns that are empty in every row,
// which sheet_to_json leaves out of the row objects)
function readSheet(worksheet) {
    const range = headerRowIndex(worksheet);
    const rows = xlsx.utils.sheet_to_json(worksheet, { range });
    const headerRow = xlsx.utils.sheet_to_json(worksheet, { header: 1, range })[0] || [];
    return { rows, headers: headerRow.filter(h => h !== undefined && h !== null && String(h).trim() !== '').map(String) };
}

// Reads the sheet called `sheetName` if the file has one (NSF templates keep the data on
// "Student Data" / "Answer Key" with instructions on another sheet). Otherwise, a file with one
// sheet per grade ("Grade 6", "Grade 7" ...) is read as one list: each row remembers that
// sheet's grade (__grade__) and, with several sheets, its name (__sheet__, for error messages).
// Otherwise the first sheet.
function parseExcelFile(filePath, sheetName = 'student data') {
    let workbook;
    try {
        workbook = xlsx.readFile(filePath);
    } catch {
        throw new HttpError(400, 'Could not read the Excel file');
    }
    const named = workbook.SheetNames.find(n => n.trim().toLowerCase() === sheetName);
    const gradeSheets = named ? [] : workbook.SheetNames
        .map(name => ({ name: name.trim(), grade: sheetGrade(name), worksheet: workbook.Sheets[name] }))
        .filter(s => s.grade);
    if (gradeSheets.length) {
        const seen = new Map();
        for (const s of gradeSheets) {
            if (seen.has(s.grade)) throw new HttpError(400, 'The file was not uploaded because it has problems. Please fix them and upload again.', [`The sheets "${seen.get(s.grade)}" and "${s.name}" are both for grade ${s.grade}. Put each grade on one sheet.`]);
            seen.set(s.grade, s.name);
        }
        const rows = [];
        const sheets = [];
        for (const s of gradeSheets) {
            const sheet = readSheet(s.worksheet);
            for (const row of sheet.rows) {
                // Row numbers name the sheet only when there is more than one
                if (gradeSheets.length > 1) Object.defineProperty(row, '__sheet__', { value: s.name });
                Object.defineProperty(row, '__grade__', { value: s.grade });
                rows.push(row);
            }
            sheets.push({ name: s.name, grade: s.grade, headers: sheet.headers });
        }
        Object.defineProperty(rows, 'headers', { value: [...new Set(sheets.flatMap(s => s.headers))] });
        Object.defineProperty(rows, 'sheets', { value: sheets });
        return rows;
    }
    const { rows, headers } = readSheet(workbook.Sheets[named || workbook.SheetNames[0]]);
    Object.defineProperty(rows, 'headers', { value: headers });
    return rows;
}

function removeFile(filePath) {
    if (filePath && fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch (e) { console.warn('Could not delete file:', e.message); }
    }
}

const reportPath = (uploadId) => path.join(REPORTS_DIR, `report_${Number(uploadId)}.pdf`);
// "How to read your report card": the explanations, emailed as a second PDF with the report
const guidePath = (uploadId) => path.join(REPORTS_DIR, `guide_${Number(uploadId)}.pdf`);

// Makes the report card and its guide
async function makePdfs(uploadId) {
    await generatePDF(uploadId, reportPath(uploadId), auth.issueRenderToken(uploadId));
    await generatePDF(uploadId, guidePath(uploadId), auth.issueRenderToken(uploadId), { guide: true });
}

// ============================================
// Helpers
// ============================================

function parseId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// SQLite stores CURRENT_TIMESTAMP as UTC "YYYY-MM-DD HH:MM:SS" with no zone, which browsers
// read as local time (5.5 hours off in India). Send it as ISO with a Z instead.
function toIsoUtc(value) {
    if (!value || typeof value !== 'string') return value;
    return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value;
}

// Upload as returned to the browser: no server file paths, timestamps in UTC
function publicUpload(u) {
    if (!u) return u;
    const { file_path, ...rest } = u;
    return {
        ...rest,
        uploaded_at: toIsoUtc(rest.uploaded_at),
        reviewed_at: toIsoUtc(rest.reviewed_at),
        email_attempted_at: toIsoUtc(rest.email_attempted_at),
        delivered_at: toIsoUtc(rest.delivered_at)
    };
}

// A school account only sees its own uploads, and only once they are approved
const schoolMaySee = (user, upload) => auth.canAccessSchool(user, upload.school_id)
    && (user.role === 'admin' || VISIBLE_TO_SCHOOLS.includes(upload.status));

// Loads an upload the current request may see, or sends 401/404 and returns null.
// A school user asking for another school's upload gets 404, so ids can't be probed.
async function loadAccessibleUpload(req, res, { allowRenderToken = false } = {}) {
    const id = parseId(req.params.id);
    const renderOk = allowRenderToken && id && auth.verifyUploadToken(auth.bearerToken(req), auth.TOKEN.RENDER, id);
    if (!req.user && !renderOk) {
        res.status(401).json({ error: 'Please log in' });
        return null;
    }
    const upload = id ? await db.getUpload(id) : null;
    if (!upload || (!renderOk && !schoolMaySee(req.user, upload))) {
        res.status(404).json({ error: 'Upload not found' });
        return null;
    }
    return upload;
}

// Makes sure the PDF exists, emails it to the principal and records the outcome.
// Once the email has gone the upload is COMPLETED.
async function sendReportEmail(upload) {
    const uploadId = upload.upload_id;
    const pdfPath = reportPath(uploadId);
    const guideFile = guidePath(uploadId);
    if (!fs.existsSync(pdfPath)) {
        await generatePDF(uploadId, pdfPath, auth.issueRenderToken(uploadId));
    }
    if (!fs.existsSync(guideFile)) {
        await generatePDF(uploadId, guideFile, auth.issueRenderToken(uploadId), { guide: true });
    }
    const result = await mailer.reportEmail({
        to: upload.principal_email,
        schoolName: upload.school_name,
        testName: upload.key_name,
        pdfPath,
        pdfName: `Report_${safeFileName(upload.school_name || upload.school_id).replace(/\s+/g, "_")}_${uploadId}.pdf`,
        guidePath: guideFile,
        guideName: 'How_to_read_your_report_card.pdf',
        // Signed, expiring link to this one PDF (only included when the server is reachable from outside)
        downloadUrl: `${PUBLIC_BASE_URL}/generated-reports/report_${uploadId}.pdf?token=${auth.issueDownloadToken(uploadId)}`
    });
    await db.setEmailStatus(uploadId, result.status, result.error);
    if (result.status === 'SENT') await db.markUploadDelivered(uploadId);
    return result;
}

const emailWarning = (result) => result.status === 'SENT' ? null
    : result.status === 'SKIPPED'
        ? 'The report was not emailed: email is not set up on the server (SMTP_USER and SMTP_PASS in backend/.env).'
        : `The report could not be emailed to the principal (${result.error}). Use "Retry email" once this is fixed.`;

// Wraps async handlers so errors reach the error handler below
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ============================================
// Public endpoints
// ============================================

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'Server is running' });
});

app.post('/api/auth/login', loginLimiter, handle(async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Username and password are required' });
    }
    const user = await db.getUserByUsername(username.trim());
    // Always run the hash check so unknown usernames take as long as wrong passwords
    const valid = auth.verifyPassword(password, user && user.password_hash);
    if (!user || !valid) {
        return res.status(401).json({ error: 'Incorrect username or password' });
    }
    const school = user.school_id ? await db.getSchool(user.school_id) : null;
    res.json({
        success: true,
        token: auth.issueSessionToken(user),
        user: {
            username: user.username,
            role: user.role,
            school_id: user.school_id,
            school_name: school ? school.school_name : null
        }
    });
}));

// Generated PDFs: a logged-in admin/own school, or the signed link from the principal's email
app.get('/generated-reports/:filename', handle(async (req, res) => {
    const match = /^(report|guide)_(\d+)\.pdf$/.exec(req.params.filename);
    const uploadId = match ? parseId(match[2]) : null;
    const isGuide = !!match && match[1] === 'guide';
    if (!uploadId) return res.status(404).send('File not found');

    let allowed = auth.verifyUploadToken(req.query.token, auth.TOKEN.DOWNLOAD, uploadId);
    if (!allowed && req.user) {
        const upload = await db.getUpload(uploadId);
        allowed = !!upload && schoolMaySee(req.user, upload);
    }
    if (!allowed) return res.status(req.user ? 404 : 401).send(req.user ? 'File not found' : 'Link is invalid or has expired');

    const filePath = isGuide ? guidePath(uploadId) : reportPath(uploadId);
    // Reports made before the guide existed get their guide on first download
    if (isGuide && !fs.existsSync(filePath) && fs.existsSync(reportPath(uploadId))) {
        await generatePDF(uploadId, filePath, auth.issueRenderToken(uploadId), { guide: true });
    }
    if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
    res.download(filePath, isGuide ? `How_to_read_report_card_${uploadId}.pdf` : `Report_Card_${uploadId}.pdf`);
}));

// Report data: admin/own school, or headless Chrome holding a render token for this upload
app.get('/api/report-data/:id', handle(async (req, res) => {
    const upload = await loadAccessibleUpload(req, res, { allowRenderToken: true });
    if (!upload) return;

    const [students, key] = await Promise.all([
        db.getStudentsByUpload(upload.upload_id),
        upload.key_id ? db.getAnswerKey(upload.key_id) : null
    ]);
    const peers = key ? await db.getPeerResults(key.key_id, upload.school_id) : [];
    const report = buildReport({
        upload,
        students,
        key,
        peers,
        reportDate: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: REPORT_TIMEZONE })
    });
    res.json({ success: true, report });
}));

// ============================================
// Logged-in endpoints
// ============================================

app.get('/api/auth/me', auth.requireAuth, (req, res) => {
    res.json({ success: true, user: req.user });
});

// Admins get every school with its principal's email; a school user only its own name
app.get('/api/schools', auth.requireAuth, handle(async (req, res) => {
    const schools = req.user.role === 'admin' ? await db.getSchoolsFull() : await db.getSchools(req.user.school_id);
    res.json({ success: true, schools: schools.map(s => ({ ...s, created_at: toIsoUtc(s.created_at) })) });
}));

// Checks the school form; returns the cleaned values or throws a 400
function schoolFields(body, { withId }) {
    const { values, problems } = checkSchool(body, { withId });
    if (problems.length) throw new HttpError(400, problems[0], problems.length > 1 ? problems : undefined);
    return values;
}

// A UDISE code belongs to one school only
async function assertUdiseFree(udiseCode, schoolId) {
    if (!udiseCode) return;
    const owner = await db.getSchoolByUdise(udiseCode);
    if (owner && owner.school_id !== schoolId) {
        throw new HttpError(409, `UDISE code ${udiseCode} already belongs to ${owner.school_name} (${owner.school_id}).`);
    }
}

app.post('/api/schools', auth.requireRole('admin'), handle(async (req, res) => {
    const fields = schoolFields(req.body || {}, { withId: true });
    if (await db.getSchool(fields.school_id)) throw new HttpError(409, `School ID ${fields.school_id} is already used.`);
    await assertUdiseFree(fields.udise_code, fields.school_id);
    await db.createSchool(fields);
    res.status(201).json({ success: true, school: await db.getSchool(fields.school_id) });
}));

app.put('/api/schools/:id', auth.requireRole('admin'), handle(async (req, res) => {
    const fields = schoolFields(req.body || {}, { withId: false });
    if (!(await db.getSchool(req.params.id))) throw new HttpError(404, 'School not found');
    await assertUdiseFree(fields.udise_code, req.params.id);
    await db.updateSchool(req.params.id, fields);
    res.json({ success: true, school: await db.getSchool(req.params.id) });
}));

// All schools as an Excel file: edit it, add rows, and import it again
app.get('/api/schools/excel', auth.requireRole('admin'), handle(async (req, res) => {
    sendXlsx(res, schoolsWorkbook(await db.getSchoolsFull()), 'NSF schools list');
}));

// Adds new schools and updates existing ones (matched on School ID) from an Excel file. All or nothing.
app.post('/api/schools/import', auth.requireRole('admin'), upload.single('file'), handle(async (req, res) => {
    const filePath = req.file && req.file.path;
    try {
        if (!req.file) throw new HttpError(400, 'No file uploaded');
        if (!looksLikeExcel(filePath)) throw new HttpError(400, 'This is not a valid Excel file');
        const { schools, errors } = parseSchoolSheet(parseExcelFile(filePath, 'schools'));

        // UDISE codes already saved for another school, unless this file gives that school a new code
        const saved = await db.getSchoolsFull();
        for (const s of schools) {
            const owner = s.udise_code && saved.find(o => o.udise_code === s.udise_code && o.school_id !== s.school_id);
            const ownerRow = owner && schools.find(r => r.school_id === owner.school_id);
            if (owner && !(ownerRow && ownerRow.udise_code)) {
                errors.push(`Row ${s.line}: UDISE code ${s.udise_code} already belongs to ${owner.school_name} (${owner.school_id}).`);
            }
        }
        if (errors.length) {
            throw new HttpError(400, 'No schools were saved because the file has problems. Please fix them and import again.', errors);
        }
        const { created, updated } = await db.importSchools(schools.map(({ line, ...s }) => s));
        const parts = [created && `${created} new school${created === 1 ? '' : 's'} added`, updated && `${updated} updated`].filter(Boolean);
        res.json({ success: true, created, updated, message: `${parts.join(', ')}.` });
    } finally {
        removeFile(filePath);
    }
}));

// Which schools have received their report for a test, and when.
// One row per school; key_id narrows it to one test (otherwise any upload counts).
const DELIVERY_ORDER = ['DELIVERED', 'NOT_EMAILED', 'WAITING', 'NOT_UPLOADED'];

app.get('/api/delivery-status', auth.requireRole('admin'), handle(async (req, res) => {
    const keyId = req.query.key_id ? parseId(req.query.key_id) : null;
    if (req.query.key_id && !keyId) throw new HttpError(400, 'key_id must be a number');
    const [schools, uploads] = await Promise.all([db.getSchoolsFull(), db.getAllUploads()]);
    const forTest = uploads.filter(u => !keyId || u.key_id === keyId);

    const rows = schools.map((school) => {
        // getAllUploads is newest first, so find() picks the latest of each kind
        const mine = forTest.filter(u => u.school_id === school.school_id);
        const delivered = mine.find(u => u.status === 'COMPLETED');
        const approved = mine.find(u => u.status === 'APPROVED');
        const waiting = mine.find(u => u.status === 'PENDING');
        const rejected = mine.find(u => u.status === 'REJECTED');
        const upload = delivered || approved || waiting || null;
        const state = delivered ? 'DELIVERED' : approved ? 'NOT_EMAILED' : waiting ? 'WAITING' : 'NOT_UPLOADED';
        return {
            school_id: school.school_id,
            school_name: school.school_name,
            district: school.district,
            udise_code: school.udise_code,
            contact_name: school.contact_name,
            phone: school.phone,
            principal_email: school.principal_email,
            state,
            upload_id: upload ? upload.upload_id : null,
            test_name: upload ? upload.key_name : null,
            total_students: upload ? upload.total_students : null,
            uploaded_at: upload ? toIsoUtc(upload.uploaded_at) : null,
            approved_at: upload && upload.status !== 'PENDING' ? toIsoUtc(upload.reviewed_at) : null,
            delivered_at: delivered ? toIsoUtc(delivered.delivered_at || delivered.email_attempted_at) : null,
            email_status: upload ? upload.email_status : null,
            email_error: upload && upload.status === 'APPROVED' ? upload.email_error : null,
            // A newer upload waiting behind a delivered report (for example a corrected file)
            newer_waiting: !!(delivered && waiting && waiting.upload_id > delivered.upload_id),
            last_rejected_at: !upload && rejected ? toIsoUtc(rejected.reviewed_at) : null
        };
    }).sort((a, b) => DELIVERY_ORDER.indexOf(a.state) - DELIVERY_ORDER.indexOf(b.state)
        || (b.delivered_at || '').localeCompare(a.delivered_at || '')
        || a.school_name.localeCompare(b.school_name));

    const counts = Object.fromEntries(DELIVERY_ORDER.map(state => [state, rows.filter(r => r.state === state).length]));
    res.json({ success: true, key_id: keyId, counts, total: rows.length, schools: rows });
}));

// Upload a school's answer sheet (NSF staff do this; schools no longer upload)
app.post('/api/upload', auth.requireRole('admin'), upload.single('file'), handle(async (req, res) => {
    const filePath = req.file && req.file.path;
    let succeeded = false;

    try {
        if (!req.file) throw new HttpError(400, 'No file uploaded');

        const schoolId = req.body.school_id;
        if (!schoolId) throw new HttpError(400, 'Please choose the school');

        const school = await db.getSchool(schoolId);
        if (!school) throw new HttpError(404, 'School not found');

        if (!looksLikeExcel(filePath)) throw new HttpError(400, 'This is not a valid Excel file');

        // With a test chosen, the file holds the options students picked and is marked with
        // that test's answer key; without one it must already hold scores.
        let key = null;
        if (req.body.key_id) {
            const keyId = parseId(req.body.key_id);
            key = keyId && await db.getAnswerKey(keyId);
            if (!key) throw new HttpError(404, 'That test no longer exists. Please refresh the page and choose again.');
        }
        const rows = parseExcelFile(filePath);
        const { errors, warnings, students } = key
            ? markAnswerSheet(rows, schoolId, key.questions)
            : validateRows(rows, schoolId);
        if (errors.length > 0) {
            throw new HttpError(400, 'The file was not uploaded because it has problems. Please fix them and upload again.', errors);
        }

        const fileName = path.basename(req.file.originalname);
        // Upload and all its students are saved together or not at all
        const uploadId = await db.createUploadWithStudents({
            school_id: schoolId,
            file_name: fileName,
            file_path: filePath,
            uploaded_by: req.user.username,
            key_id: key ? key.key_id : null
        }, students);

        succeeded = true;
        res.json({
            success: true,
            message: `Uploaded ${students.length} students for ${school.school_name}`,
            upload_id: uploadId,
            total_students: students.length,
            status: 'PENDING',
            warnings,
            // Signs that the data, not the students, explains the scores (see data-checks.js)
            data_checks: key ? dataChecks({ students, questions: key.questions }) : []
        });
    } finally {
        // A failed upload leaves no file behind (the database part is a transaction)
        if (!succeeded) removeFile(filePath);
    }
}));

// Uploads list: admins see all, a school user only its own approved reports
app.get('/api/uploads', auth.requireAuth, handle(async (req, res) => {
    const isSchool = req.user.role === 'school';
    const uploads = (await db.getAllUploads(isSchool ? req.user.school_id : null))
        .filter(u => !isSchool || VISIBLE_TO_SCHOOLS.includes(u.status));
    res.json({ success: true, uploads: uploads.map(publicUpload) });
}));

app.get('/api/upload/:id', auth.requireAuth, handle(async (req, res) => {
    const upload = await loadAccessibleUpload(req, res);
    if (!upload) return;
    const students = await db.getStudentsByUpload(upload.upload_id);
    // Admins also get the data checks for an answer-key upload, to read before approving
    let checks;
    if (req.user.role === 'admin' && upload.key_id) {
        const key = await db.getAnswerKey(upload.key_id);
        checks = key ? dataChecks({ students, questions: key.questions }) : [];
    }
    res.json({ success: true, upload: publicUpload(upload), students, ...(checks ? { data_checks: checks } : {}) });
}));

// ============================================
// Answer keys and templates
// ============================================

// What schools need to choose a test; admins also get usage counts and the questions
function publicKey(k, { withQuestions = false } = {}) {
    const { questions, ...rest } = k;
    return {
        key_id: rest.key_id,
        name: rest.name,
        class_name: rest.class_name,
        // Grades the key covers (from its Grade column); [] for a key without one
        grades: keyGrades(questions),
        question_count: questions.length,
        subjects: subjectsOf(questions),
        uploaded_at: toIsoUtc(rest.uploaded_at),
        ...(withQuestions ? { file_name: rest.file_name, uploaded_by: rest.uploaded_by, upload_count: rest.upload_count, questions } : {})
    };
}

const safeFileName = (name) => String(name).replace(/[^A-Za-z0-9 ._-]+/g, '').trim().slice(0, 80) || 'template';

function sendXlsx(res, buffer, fileName) {
    res.set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${safeFileName(fileName)}.xlsx"`,
        'Cache-Control': 'no-store'
    });
    res.send(buffer);
}

app.get('/api/answer-keys', auth.requireAuth, handle(async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const keys = await db.listAnswerKeys();
    res.json({ success: true, answer_keys: keys.map(k => publicKey(k, { withQuestions: isAdmin })) });
}));

// Correct answers are for admins only
app.get('/api/answer-keys/:id', auth.requireRole('admin'), handle(async (req, res) => {
    const key = await db.getAnswerKey(parseId(req.params.id));
    if (!key) throw new HttpError(404, 'Answer key not found');
    res.json({ success: true, answer_key: publicKey(key, { withQuestions: true }) });
}));

// The answer sheet a school fills in for one test (no correct answers in it)
app.get('/api/answer-keys/:id/template', auth.requireAuth, handle(async (req, res) => {
    const key = await db.getAnswerKey(parseId(req.params.id));
    if (!key) throw new HttpError(404, 'Test not found');
    sendXlsx(res, templates.answerSheetTemplate(key), `${key.name} - answer sheet`);
}));

app.get('/api/templates/answer-key', auth.requireRole('admin'), (req, res) => {
    sendXlsx(res, templates.answerKeyTemplate(), 'NSF answer key template');
});

app.post('/api/answer-keys', auth.requireRole('admin'), upload.single('file'), handle(async (req, res) => {
    const filePath = req.file && req.file.path;
    try {
        if (!req.file) throw new HttpError(400, 'No file uploaded');
        const name = String(req.body.name || '').trim();
        const className = String(req.body.class_name || '').trim();
        if (!name) throw new HttpError(400, 'Please give the test a name');
        if (name.length > 100 || className.length > 30) throw new HttpError(400, 'The test name or class is too long');
        if (!looksLikeExcel(filePath)) throw new HttpError(400, 'This is not a valid Excel file');

        const { errors, warnings, questions } = parseAnswerKey(parseExcelFile(filePath, 'answer key'));
        if (errors.length) {
            throw new HttpError(400, 'The answer key was not saved because it has problems. Please fix them and upload again.', errors);
        }
        const keyId = await db.createAnswerKey({
            name,
            class_name: className,
            file_name: path.basename(req.file.originalname),
            questions,
            uploaded_by: req.user.username
        });
        res.json({ success: true, warnings, answer_key: publicKey(await db.getAnswerKey(keyId), { withQuestions: true }) });
    } finally {
        // The key is stored in the database; the uploaded file is not kept
        removeFile(filePath);
    }
}));

app.delete('/api/answer-keys/:id', auth.requireRole('admin'), handle(async (req, res) => {
    const key = await db.getAnswerKey(parseId(req.params.id));
    if (!key) throw new HttpError(404, 'Answer key not found');
    if (key.upload_count > 0) {
        throw new HttpError(409, `This answer key was used to mark ${key.upload_count} upload${key.upload_count === 1 ? '' : 's'}. Delete those uploads first.`);
    }
    await db.deleteAnswerKey(key.key_id);
    res.json({ success: true });
}));

// ============================================
// Admin-only endpoints
// ============================================

async function deleteUploadAndFiles(uploadId) {
    const upload = await db.getUpload(uploadId);
    if (!upload) return false;
    await db.deleteUpload(uploadId); // students go with it (ON DELETE CASCADE)
    removeFile(upload.file_path);
    removeFile(reportPath(uploadId));
    removeFile(guidePath(uploadId));
    return true;
}

app.post('/api/uploads/bulk-delete', auth.requireRole('admin'), handle(async (req, res) => {
    const ids = Array.isArray(req.body.upload_ids) ? req.body.upload_ids.map(parseId) : [];
    if (ids.length === 0 || ids.length > 500 || ids.includes(null)) {
        return res.status(400).json({ error: 'upload_ids must be a list of 1-500 upload ids' });
    }
    let deleted = 0;
    for (const id of ids) {
        if (await deleteUploadAndFiles(id)) deleted++;
    }
    res.json({ success: true, message: `${deleted} uploads deleted successfully` });
}));

app.delete('/api/upload/:id', auth.requireRole('admin'), handle(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id || !(await deleteUploadAndFiles(id))) {
        return res.status(404).json({ error: 'Upload not found' });
    }
    res.json({ success: true, message: 'Upload and students data deleted successfully' });
}));

// Only one approval/email job per upload at a time (PDF generation takes a few seconds)
const uploadsInProgress = new Set();

async function withUploadLock(uploadId, res, fn) {
    if (uploadsInProgress.has(uploadId)) {
        return res.status(409).json({ error: 'This upload is already being processed' });
    }
    uploadsInProgress.add(uploadId);
    try {
        return await fn();
    } finally {
        uploadsInProgress.delete(uploadId);
    }
}

app.post('/api/approve-upload', auth.requireRole('admin'), handle(async (req, res) => {
    const uploadId = parseId(req.body.upload_id);
    const { status } = req.body;
    const notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, MAX_NOTES_LENGTH) : '';
    if (!uploadId || !['APPROVED', 'REJECTED'].includes(status)) {
        return res.status(400).json({ error: 'upload_id and a status of APPROVED or REJECTED are required' });
    }

    await withUploadLock(uploadId, res, async () => {
        const upload = await db.getUpload(uploadId);
        if (!upload) return res.status(404).json({ error: 'Upload not found' });
        if (upload.status !== 'PENDING') {
            return res.status(409).json({ error: `Upload is already ${upload.status}` });
        }

        if (status === 'REJECTED') {
            // The reason is shown to the school so they know what to fix
            await db.transitionUploadStatus(uploadId, 'PENDING', 'REJECTED', req.user.username, notes || null);
            return res.json({ success: true, message: 'Upload rejected', upload_id: uploadId, status });
        }

        // An upload whose data checks found warnings (e.g. answers in the wrong column, a key that
        // looks wrong) is only approved when the admin confirms it, and the confirmation is recorded
        let reviewNotes = notes;
        if (upload.key_id) {
            const key = await db.getAnswerKey(upload.key_id);
            const warnings = key ? dataChecks({ students: await db.getStudentsByUpload(uploadId), questions: key.questions }).filter(c => c.level === 'warning') : [];
            if (warnings.length && req.body.accept_data_warnings !== true) {
                return res.status(409).json({
                    error: 'This upload has data warnings. Check them before approving, or confirm that the data is right.',
                    code: 'DATA_WARNINGS',
                    details: warnings.map(w => w.title)
                });
            }
            if (warnings.length) {
                const accepted = `Approved despite data warnings: ${warnings.map(w => w.title).join('; ')}`;
                reviewNotes = (notes ? `${notes}. ${accepted}` : accepted).slice(0, MAX_NOTES_LENGTH);
            }
        }

        // Make the PDFs first, so a failure leaves the upload PENDING and it can be retried
        const pdfPath = reportPath(uploadId);
        await makePdfs(uploadId);

        const changed = await db.transitionUploadStatus(uploadId, 'PENDING', 'APPROVED', req.user.username, reviewNotes || null);
        if (!changed) {
            removeFile(pdfPath);
            removeFile(guidePath(uploadId));
            return res.status(409).json({ error: 'Upload status changed while processing' });
        }

        const email = await sendReportEmail(upload);
        res.json({
            success: true,
            message: email.status === 'SENT' ? 'Upload approved and the report emailed to the principal' : 'Upload approved and report generated',
            upload_id: uploadId,
            status: email.status === 'SENT' ? 'COMPLETED' : 'APPROVED',
            email_status: email.status,
            warning: emailWarning(email)
        });
    });
}));

// Makes the report card PDF for an upload that has not been approved yet, so the admin can
// check it before it goes to the principal (download it afterwards from /generated-reports)
app.post('/api/upload/:id/preview', auth.requireRole('admin'), handle(async (req, res) => {
    const uploadId = parseId(req.params.id);
    if (!uploadId) return res.status(404).json({ error: 'Upload not found' });
    await withUploadLock(uploadId, res, async () => {
        const upload = await db.getUpload(uploadId);
        if (!upload) return res.status(404).json({ error: 'Upload not found' });
        if (upload.status !== 'PENDING') {
            return res.status(409).json({ error: 'This report has already been made; download it with "PDF".' });
        }
        await makePdfs(uploadId);
        res.json({ success: true, upload_id: uploadId });
    });
}));

// Retry emailing the report after a failure
app.post('/api/upload/:id/resend-email', auth.requireRole('admin'), handle(async (req, res) => {
    const uploadId = parseId(req.params.id);
    if (!uploadId) return res.status(404).json({ error: 'Upload not found' });

    await withUploadLock(uploadId, res, async () => {
        const upload = await db.getUpload(uploadId);
        if (!upload) return res.status(404).json({ error: 'Upload not found' });
        if (upload.status !== 'APPROVED') {
            return res.status(409).json({ error: upload.status === 'COMPLETED' ? 'The report has already been emailed' : 'Only approved uploads can be emailed' });
        }
        const email = await sendReportEmail(upload);
        res.json({
            success: email.status === 'SENT',
            email_status: email.status,
            message: email.status === 'SENT' ? 'Report emailed to the principal' : undefined,
            warning: emailWarning(email)
        });
    });
}));

// User accounts
app.get('/api/users', auth.requireRole('admin'), handle(async (req, res) => {
    res.json({ success: true, users: await db.listUsers() });
}));

app.post('/api/users', auth.requireRole('admin'), handle(async (req, res) => {
    const { username, password, role, school_id } = req.body || {};
    if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
        return res.status(400).json({ error: 'Username must be 3-50 letters, numbers, dots, dashes or underscores' });
    }
    if (!['admin', 'school'].includes(role)) {
        return res.status(400).json({ error: 'role must be admin or school' });
    }
    const passwordError = auth.validateNewPassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    if (role === 'school' && !(await db.getSchool(school_id))) {
        return res.status(400).json({ error: 'A valid school_id is required for school accounts' });
    }
    if (await db.getUserByUsername(username)) {
        return res.status(409).json({ error: 'That username is taken' });
    }
    const userId = await db.createUser({ username, password_hash: auth.hashPassword(password), role, school_id });
    res.status(201).json({ success: true, user_id: userId });
}));

// ============================================
// Errors
// ============================================

app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    }
    if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'Invalid file upload';
        return res.status(400).json({ error: message });
    }
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
        return res.status(400).json({ error: 'Invalid request body' });
    }
    // Details go to the server log, not to the browser
    console.error(`Error on ${req.method} ${req.path}:`, err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

// ============================================
// Start
// ============================================

// Creates the first admin from ADMIN_USERNAME / ADMIN_PASSWORD if no admin exists yet
async function ensureAdminAccount() {
    if (await db.countAdmins() > 0) return;
    const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
    if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
        console.warn('⚠️  No admin account exists. Set ADMIN_USERNAME and ADMIN_PASSWORD in .env and restart, or run: node scripts/create-user.js');
        return;
    }
    const passwordError = auth.validateNewPassword(ADMIN_PASSWORD);
    if (passwordError || !USERNAME_PATTERN.test(ADMIN_USERNAME)) {
        console.error(`❌ Cannot create admin account: ${passwordError || 'invalid ADMIN_USERNAME'}`);
        return;
    }
    await db.createUser({ username: ADMIN_USERNAME, password_hash: auth.hashPassword(ADMIN_PASSWORD), role: 'admin' });
    console.log(`👤 Admin account "${ADMIN_USERNAME}" created. You can now remove ADMIN_PASSWORD from .env.`);
}

async function startServer() {
    if (!(await testConnection())) {
        console.error('❌ Database connection failed. Not starting.');
        process.exit(1);
    }
    await ensureAdminAccount();

    const server = app.listen(PORT, () => {
        console.log(`\n🚀 Server running on http://localhost:${PORT}`);
        console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log(`📁 Upload directory: ${UPLOAD_DIR}\n`);
    });

    // Close the shared Chrome on shutdown
    const shutdown = () => {
        server.close();
        generatePDF.closeBrowser().finally(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

if (require.main === module) startServer();

module.exports = app;
