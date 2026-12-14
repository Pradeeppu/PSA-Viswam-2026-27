require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const xlsx = require('xlsx');
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const { db, testConnection } = require('./db');
const auth = require('./auth');
const generatePDF = require('./scripts/generate-pdf');
const { validateRows, subjectColumns, identityColumns } = require('./validate-upload');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
// Where n8n reaches this server to mark an upload COMPLETED (defaults to the public address)
const CALLBACK_BASE_URL = (process.env.N8N_CALLBACK_BASE_URL || PUBLIC_BASE_URL).replace(/\/+$/, '');
const REPORTS_DIR = path.resolve(__dirname, process.env.REPORTS_DIR || 'n8n_files');
const UPLOAD_DIR = path.resolve(__dirname, process.env.UPLOAD_DIR || 'uploads');
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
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
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173' }));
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

function parseExcelFile(filePath) {
    try {
        const workbook = xlsx.readFile(filePath);
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        return xlsx.utils.sheet_to_json(worksheet);
    } catch {
        throw new HttpError(400, 'Could not read the Excel file');
    }
}

function removeFile(filePath) {
    if (filePath && fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch (e) { console.warn('Could not delete file:', e.message); }
    }
}

const reportPath = (uploadId) => path.join(REPORTS_DIR, `report_${Number(uploadId)}.pdf`);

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
        email_attempted_at: toIsoUtc(rest.email_attempted_at)
    };
}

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
    if (!upload || (!renderOk && !auth.canAccessSchool(req.user, upload.school_id))) {
        res.status(404).json({ error: 'Upload not found' });
        return null;
    }
    return upload;
}

// Calls an n8n webhook. Returns { status: 'SENT' | 'FAILED' | 'SKIPPED', error }.
// n8n answers only after its workflow has finished, so SENT means the workflow ran.
async function triggerN8nWebhook(webhookUrl, data) {
    if (!webhookUrl) {
        console.log('⚠️  n8n webhook URL is not configured. Skipping webhook call.');
        return { status: 'SKIPPED', error: 'n8n webhook URL is not configured' };
    }
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (process.env.N8N_WEBHOOK_SECRET) headers['X-Webhook-Secret'] = process.env.N8N_WEBHOOK_SECRET;
        await axios.post(webhookUrl, data, { headers, timeout: 30000 });
        return { status: 'SENT', error: null };
    } catch (error) {
        const detail = error.response ? `n8n answered HTTP ${error.response.status}` : error.code || error.message;
        console.error('n8n webhook error:', detail);
        return { status: 'FAILED', error: detail };
    }
}

// Makes sure the PDF exists, hands it to n8n to email the principal, and records the outcome.
async function sendReportEmail(upload) {
    const uploadId = upload.upload_id;
    if (!fs.existsSync(reportPath(uploadId))) {
        await generatePDF(uploadId, reportPath(uploadId), auth.issueRenderToken(uploadId));
    }
    const result = await triggerN8nWebhook(process.env.N8N_WEBHOOK_APPROVAL_TRIGGER, {
        upload_id: uploadId,
        school_id: upload.school_id,
        school_name: upload.school_name,
        principal_email: upload.principal_email,
        district: upload.district,
        total_students: upload.total_students,
        file_name: upload.file_name,
        approved_at: new Date().toISOString(),
        // Signed, expiring link: works for this one PDF only
        pdf_url: `${PUBLIC_BASE_URL}/generated-reports/report_${uploadId}.pdf?token=${auth.issueDownloadToken(uploadId)}`,
        pdf_name: `Report_Card_${uploadId}.pdf`,
        // n8n must POST { upload_id, callback_token } to callback_url when the email has gone
        callback_url: `${CALLBACK_BASE_URL}/api/complete-upload`,
        callback_token: auth.issueCallbackToken(uploadId)
    });
    await db.setEmailStatus(uploadId, result.status, result.error);
    return result;
}

const emailWarning = (result) => result.status === 'SENT' ? null
    : result.status === 'SKIPPED'
        ? 'The report was not emailed: n8n is not configured on the server.'
        : `The report could not be emailed to the principal (${result.error}). Use "Retry email" once n8n is reachable.`;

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

// n8n calls this after emailing the principal. It must present the callback token
// the backend sent it for this upload; only an APPROVED upload can become COMPLETED.
app.post('/api/complete-upload', handle(async (req, res) => {
    const uploadId = parseId(req.body && req.body.upload_id);
    const token = req.body && req.body.callback_token;
    if (!uploadId || !auth.verifyUploadToken(token, auth.TOKEN.CALLBACK, uploadId)) {
        return res.status(401).json({ error: 'Invalid or expired callback token' });
    }
    const changed = await db.transitionUploadStatus(uploadId, 'APPROVED', 'COMPLETED', 'n8n-automation');
    if (!changed) {
        return res.status(409).json({ error: 'Upload is not in APPROVED state' });
    }
    await db.setEmailStatus(uploadId, 'SENT', null);
    res.json({ success: true, message: 'Upload status updated to COMPLETED' });
}));

// Generated PDFs: a logged-in admin/own school, or the signed link from the principal's email
app.get('/generated-reports/:filename', handle(async (req, res) => {
    const match = /^report_(\d+)\.pdf$/.exec(req.params.filename);
    const uploadId = match ? parseId(match[1]) : null;
    if (!uploadId) return res.status(404).send('File not found');

    let allowed = auth.verifyUploadToken(req.query.token, auth.TOKEN.DOWNLOAD, uploadId);
    if (!allowed && req.user) {
        const upload = await db.getUpload(uploadId);
        allowed = !!upload && auth.canAccessSchool(req.user, upload.school_id);
    }
    if (!allowed) return res.status(req.user ? 404 : 401).send(req.user ? 'File not found' : 'Link is invalid or has expired');

    const filePath = reportPath(uploadId);
    if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
    res.download(filePath, `Report_Card_${uploadId}.pdf`);
}));

// Report data: admin/own school, or headless Chrome holding a render token for this upload
app.get('/api/report-data/:id', handle(async (req, res) => {
    const upload = await loadAccessibleUpload(req, res, { allowRenderToken: true });
    if (!upload) return;

    const students = (await db.getStudentsByUpload(upload.upload_id)).map(s => {
        try {
            return { ...s, response_data: typeof s.response_data === 'string' ? JSON.parse(s.response_data) : s.response_data };
        } catch {
            return { ...s, response_data: {} };
        }
    });
    const rows = students.map(s => s.response_data || {});

    res.json({
        success: true,
        school_name: upload.school_name,
        district: upload.district,
        total_students: upload.total_students,
        report_date: new Date(toIsoUtc(upload.uploaded_at)).toLocaleDateString('en-IN', {
            day: '2-digit', month: 'short', year: 'numeric', timeZone: process.env.REPORT_TIMEZONE || 'Asia/Kolkata'
        }),
        // Only these columns are averaged; roll numbers, class, IDs etc. never are
        subject_columns: subjectColumns(rows),
        identity_columns: identityColumns(rows),
        students
    });
}));

// ============================================
// Logged-in endpoints
// ============================================

app.get('/api/auth/me', auth.requireAuth, (req, res) => {
    res.json({ success: true, user: req.user });
});

// Admins get every school; a school user only its own
app.get('/api/schools', auth.requireAuth, handle(async (req, res) => {
    const schools = await db.getSchools(req.user.role === 'school' ? req.user.school_id : null);
    res.json({ success: true, schools });
}));

// Upload an Excel file. School users always upload for their own school.
app.post('/api/upload', auth.requireRole('admin', 'school'), upload.single('file'), handle(async (req, res) => {
    const filePath = req.file && req.file.path;
    let succeeded = false;

    try {
        if (!req.file) throw new HttpError(400, 'No file uploaded');

        const schoolId = req.user.role === 'school' ? req.user.school_id : req.body.school_id;
        if (!schoolId) throw new HttpError(400, 'school_id is required');

        const school = await db.getSchool(schoolId);
        if (!school) throw new HttpError(404, 'School not found');

        if (!looksLikeExcel(filePath)) throw new HttpError(400, 'This is not a valid Excel file');

        const { errors, warnings, students } = validateRows(parseExcelFile(filePath), schoolId);
        if (errors.length > 0) {
            throw new HttpError(400, 'The file was not uploaded because it has problems. Please fix them and upload again.', errors);
        }

        const fileName = path.basename(req.file.originalname);
        // Upload and all its students are saved together or not at all
        const uploadId = await db.createUploadWithStudents({
            school_id: schoolId,
            file_name: fileName,
            file_path: filePath,
            uploaded_by: req.user.username
        }, students);

        // Tell the admin; a failure here doesn't affect the upload itself
        triggerN8nWebhook(process.env.N8N_WEBHOOK_UPLOAD_NOTIFICATION, {
            upload_id: uploadId,
            school_id: schoolId,
            school_name: school.school_name,
            file_name: fileName,
            total_students: students.length,
            admin_email: process.env.ADMIN_EMAIL,
            uploaded_at: new Date().toISOString()
        });

        succeeded = true;
        res.json({
            success: true,
            message: 'File uploaded successfully',
            upload_id: uploadId,
            total_students: students.length,
            status: 'PENDING',
            warnings
        });
    } finally {
        // A failed upload leaves no file behind (the database part is a transaction)
        if (!succeeded) removeFile(filePath);
    }
}));

// Uploads list: admins see all, a school user only its own
app.get('/api/uploads', auth.requireAuth, handle(async (req, res) => {
    const uploads = await db.getAllUploads(req.user.role === 'school' ? req.user.school_id : null);
    res.json({ success: true, uploads: uploads.map(publicUpload) });
}));

app.get('/api/upload/:id', auth.requireAuth, handle(async (req, res) => {
    const upload = await loadAccessibleUpload(req, res);
    if (!upload) return;
    const students = await db.getStudentsByUpload(upload.upload_id);
    res.json({ success: true, upload: publicUpload(upload), students });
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

        // Make the PDF first, so a failure leaves the upload PENDING and it can be retried
        const pdfPath = reportPath(uploadId);
        await generatePDF(uploadId, pdfPath, auth.issueRenderToken(uploadId));

        const changed = await db.transitionUploadStatus(uploadId, 'PENDING', 'APPROVED', req.user.username, notes || null);
        if (!changed) {
            removeFile(pdfPath);
            return res.status(409).json({ error: 'Upload status changed while processing' });
        }

        const email = await sendReportEmail(upload);
        res.json({
            success: true,
            message: 'Upload approved and report generated',
            upload_id: uploadId,
            status,
            email_status: email.status,
            warning: emailWarning(email)
        });
    });
}));

// Retry handing the report to n8n after an email failure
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
            message: email.status === 'SENT' ? 'Report sent to n8n for emailing' : undefined,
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
