// End-to-end API tests: run with `npm test` from backend/.
// Uses a temporary database and folders and a fake n8n server; never touches real data.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// ---------- Environment (must be set before the app is loaded) ----------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reportcard-test-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: String(PORT),
    PUBLIC_BASE_URL: BASE,
    DB_PATH: path.join(TMP, 'test.sqlite'),
    UPLOAD_DIR: path.join(TMP, 'uploads'),
    REPORTS_DIR: path.join(TMP, 'reports'),
    JWT_SECRET: crypto.randomBytes(48).toString('hex'),
    LOGIN_RATE_LIMIT: '1000',
    N8N_WEBHOOK_SECRET: '',
    TRUST_PROXY: '',
    ADMIN_EMAIL: 'admin@example.org'
});

// ---------- Fake n8n ----------
const n8n = { received: [], fail: false };
const n8nServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
        n8n.received.push({ path: req.url, body: JSON.parse(body || '{}') });
        res.writeHead(n8n.fail ? 500 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: !n8n.fail }));
    });
});

let server;
let xlsx;
let generatePDF;
const tokens = {};

// ---------- Helpers ----------
function excel(rows) {
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(rows), 'Sheet1');
    return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

async function call(method, urlPath, { token, body, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + urlPath, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
}

function uploadFile(token, buffer, { name = 'data.xlsx', schoolId } = {}) {
    const form = new FormData();
    form.append('file', new Blob([buffer]), name);
    if (schoolId) form.append('school_id', schoolId);
    return call('POST', '/api/upload', { token, form });
}

const login = async (username, password) => (await call('POST', '/api/auth/login', { body: { username, password } })).json?.token;

const goodRows = [
    { student_name: 'Asha', class: '7', roll_number: '101', Maths: 40, Science: 70 },
    { student_name: 'Ravi', class: '7', roll_number: '205', Maths: 60, Science: 90 }
];

// ---------- Setup ----------
before(async () => {
    await new Promise(r => n8nServer.listen(0, '127.0.0.1', r));
    const n8nUrl = `http://127.0.0.1:${n8nServer.address().port}`;
    process.env.N8N_WEBHOOK_UPLOAD_NOTIFICATION = `${n8nUrl}/webhook/new-upload`;
    process.env.N8N_WEBHOOK_APPROVAL_TRIGGER = `${n8nUrl}/webhook/upload-approved`;

    const app = require('../server');
    const { db, testConnection } = require('../db');
    const auth = require('../auth');
    xlsx = require('xlsx');
    generatePDF = require('../scripts/generate-pdf');

    assert.ok(await testConnection());
    const make = (username, role, school_id) =>
        db.createUser({ username, password_hash: auth.hashPassword(`${username}-password-123`), role, school_id });
    await make('admin1', 'admin');
    await make('school1', 'school', 'SCH001');
    await make('school2', 'school', 'SCH002');

    await new Promise(r => { server = app.listen(PORT, '127.0.0.1', r); });
    tokens.admin = await login('admin1', 'admin1-password-123');
    tokens.s1 = await login('school1', 'school1-password-123');
    tokens.s2 = await login('school2', 'school2-password-123');
});

after(async () => {
    await generatePDF.closeBrowser();
    await new Promise(r => server.close(r));
    await new Promise(r => n8nServer.close(r));
    await require('../db').closeDatabase();
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

// ---------- Access control ----------

test('logins work and a wrong password is refused', async () => {
    assert.ok(tokens.admin && tokens.s1 && tokens.s2);
    const r = await call('POST', '/api/auth/login', { body: { username: 'school1', password: 'wrong-password-xyz' } });
    assert.equal(r.status, 401);
});

test('every data endpoint needs a login', async () => {
    for (const [method, p, body] of [
        ['GET', '/api/uploads'], ['GET', '/api/schools'], ['GET', '/api/upload/1'], ['GET', '/api/report-data/1'],
        ['POST', '/api/approve-upload', { upload_id: 1, status: 'APPROVED' }], ['DELETE', '/api/upload/1'],
        ['POST', '/api/uploads/bulk-delete', { upload_ids: [1] }], ['GET', '/api/users'], ['POST', '/api/upload/1/resend-email']
    ]) {
        assert.equal((await call(method, p, { body })).status, 401, `${method} ${p}`);
    }
    assert.equal((await uploadFile(null, excel(goodRows), { schoolId: 'SCH001' })).status, 401);
});

test('the repository folder and database are not served', async () => {
    for (const p of ['/static/backend/database.sqlite', '/static/backend/.env', '/report-template/../db.js']) {
        assert.equal((await fetch(BASE + p)).status, 404, p);
    }
});

test('school accounts cannot use admin actions', async () => {
    assert.equal((await call('POST', '/api/approve-upload', { token: tokens.s1, body: { upload_id: 1, status: 'APPROVED' } })).status, 403);
    assert.equal((await call('DELETE', '/api/upload/1', { token: tokens.s1 })).status, 403);
    assert.equal((await call('POST', '/api/users', { token: tokens.s1, body: { username: 'evil', password: 'x'.repeat(20), role: 'admin' } })).status, 403);
});

test('schools only see and upload for their own school', async () => {
    const up = await uploadFile(tokens.s1, excel(goodRows), { schoolId: 'SCH002' }); // tries another school
    assert.equal(up.status, 200, up.text);
    const id = up.json.upload_id;

    const mine = await call('GET', `/api/upload/${id}`, { token: tokens.s1 });
    assert.equal(mine.json.upload.school_id, 'SCH001');
    assert.equal(mine.json.upload.uploaded_by, 'school1');
    assert.ok(!('file_path' in mine.json.upload));

    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.s2 })).status, 404);
    assert.equal((await call('GET', `/api/report-data/${id}`, { token: tokens.s2 })).status, 404);
    const list = await call('GET', '/api/uploads', { token: tokens.s2 });
    assert.ok(list.json.uploads.every(u => u.school_id === 'SCH002'));
    const schools = await call('GET', '/api/schools', { token: tokens.s2 });
    assert.deepEqual(schools.json.schools.map(s => s.school_id), ['SCH002']);
});

// ---------- Upload validation ----------

test('files with problems are rejected with a list of rows to fix', async () => {
    const cases = [
        [[{ foo: 1, bar: 2 }], /student name or roll number column/],
        [[{ student_name: 'A', roll_number: '1' }, { student_name: 'B', roll_number: '1' }], /roll number 1 already appears in row 2/],
        [[{ student_name: 'A', class: '7', roll_number: '1', school_id: 'SCH002' }], /says school "SCH002"/],
        [[{ student_name: 'A', roll_number: '1', Maths: 5 }, { student_name: '', roll_number: '', Maths: 7 }], /Row 3: has neither/],
        [[{ student_name: 'A', roll_number: '1', Maths: -5 }], /negative score/]
    ];
    for (const [rows, expected] of cases) {
        const r = await uploadFile(tokens.s1, excel(rows));
        assert.equal(r.status, 400, JSON.stringify(rows));
        assert.match(r.json.details.join(' | '), expected);
    }
    // Same roll number in different classes is fine
    const ok = await uploadFile(tokens.s1, excel([
        { student_name: 'A', class: '6', roll_number: '1', Maths: 5 },
        { student_name: 'B', class: '7', roll_number: '1', Maths: 6 }
    ]));
    assert.equal(ok.status, 200, ok.text);
});

test('non-Excel content and unknown schools are refused without leaving files', async () => {
    const before = fs.readdirSync(process.env.UPLOAD_DIR).length;
    assert.equal((await uploadFile(tokens.s1, Buffer.from('not excel'), { name: 'x.xlsx' })).status, 400);
    assert.equal((await uploadFile(tokens.s1, excel(goodRows), { name: 'x.csv' })).status, 400);
    assert.equal((await uploadFile(tokens.admin, excel(goodRows), { schoolId: 'NOPE' })).status, 404);
    assert.equal((await uploadFile(tokens.s1, excel([{ foo: 1 }]))).status, 400);
    assert.equal(fs.readdirSync(process.env.UPLOAD_DIR).length, before);
    for (const f of fs.readdirSync(process.env.UPLOAD_DIR)) assert.match(f, /^[0-9a-f-]{36}\.xlsx?$/);
});

test('uploads without scores succeed with a warning', async () => {
    const r = await uploadFile(tokens.s1, excel([{ student_name: 'A', roll_number: '1', remarks: 'good' }]));
    assert.equal(r.status, 200);
    assert.match(r.json.warnings.join(' '), /No columns with numeric scores/);
});

test('report data averages only score columns, never roll numbers or class', async () => {
    const up = await uploadFile(tokens.s1, excel(goodRows));
    const data = await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.s1 });
    assert.deepEqual(data.json.subject_columns.sort(), ['Maths', 'Science']);
    assert.deepEqual(data.json.identity_columns.sort(), ['class', 'roll_number', 'student_name']);
});

test('timestamps are sent as UTC ISO strings', async () => {
    const list = await call('GET', '/api/uploads', { token: tokens.s1 });
    assert.match(list.json.uploads[0].uploaded_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

// ---------- Approval, PDF and email ----------

test('approval makes a PDF, emails it via n8n and n8n can mark it completed', { timeout: 120000 }, async () => {
    const payload = '<img src=x onerror="document.title=\'XSS\'">';
    const up = await uploadFile(tokens.s1, excel([...goodRows, { student_name: payload, class: '7', roll_number: '9', Maths: 50, [payload]: payload }]));
    const id = up.json.upload_id;
    n8n.fail = false;
    n8n.received.length = 0;

    const ap = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    assert.equal(ap.status, 200, ap.text);
    assert.equal(ap.json.email_status, 'SENT');
    assert.equal(ap.json.warning, null);

    const sent = n8n.received.find(r => r.path === '/webhook/upload-approved').body;
    assert.equal(sent.upload_id, id);
    assert.equal(sent.principal_email, 'principal.sch001@example.org');
    assert.equal(sent.callback_url, `${BASE}/api/complete-upload`);

    // The emailed link works without a login, and only for this PDF
    const pdf = await fetch(sent.pdf_url);
    assert.equal(pdf.status, 200);
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await fetch(sent.pdf_url.replace(`report_${id}`, `report_${id + 1}`))).status, 401);
    assert.equal((await call('GET', `/generated-reports/report_${id}.pdf`)).status, 401);
    assert.equal((await call('GET', `/generated-reports/report_${id}.pdf`, { token: tokens.s2 })).status, 404);

    // Approving twice is refused
    assert.equal((await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } })).status, 409);

    // n8n callback: needs the token it was given
    assert.equal((await call('POST', '/api/complete-upload', { body: { upload_id: id } })).status, 401);
    assert.equal((await call('POST', '/api/complete-upload', { body: { upload_id: id + 1, callback_token: sent.callback_token } })).status, 401);
    assert.equal((await call('POST', '/api/complete-upload', { body: { upload_id: id, callback_token: sent.callback_token } })).status, 200);
    assert.equal((await call('POST', '/api/complete-upload', { body: { upload_id: id, callback_token: sent.callback_token } })).status, 409);
    const done = await call('GET', `/api/upload/${id}`, { token: tokens.admin });
    assert.equal(done.json.upload.status, 'COMPLETED');
    assert.equal(done.json.upload.reviewed_by, 'n8n-automation');
});

test('report page shows uploaded HTML as text, under a strict CSP', { timeout: 60000 }, async () => {
    const payload = '<img src=x onerror="document.title=\'XSS\'">';
    const id = (await uploadFile(tokens.s1, excel([{ student_name: payload, roll_number: '1', Maths: 5, [payload]: payload }]))).json.upload_id;

    // Render it in Chrome exactly as the PDF generator does
    const puppeteer = require('puppeteer');
    const auth = require('../auth');
    const browser = await puppeteer.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setExtraHTTPHeaders({ Authorization: `Bearer ${auth.issueRenderToken(id)}` });
        await page.goto(`${BASE}/report-template/report.html?id=${id}`, { waitUntil: 'networkidle0' });
        await page.waitForSelector('body[data-ready="true"]');
        assert.notEqual(await page.title(), 'XSS');
        assert.ok((await page.$eval('body', b => b.innerText)).includes('<img src=x'));
    } finally {
        await browser.close();
    }

    const res = await fetch(`${BASE}/report-template/report.html`);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /script-src-attr 'none'/);
    const js = fs.readFileSync(path.join(__dirname, '..', 'report-template', 'report.js'), 'utf8');
    assert.ok(!/\.innerHTML\s*[+]?=/.test(js), 'report.js must not assign innerHTML');
});

test('when n8n is down the admin is told, and can retry the email', { timeout: 120000 }, async () => {
    const id = (await uploadFile(tokens.s1, excel(goodRows))).json.upload_id;
    n8n.fail = true;
    const ap = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    assert.equal(ap.status, 200);
    assert.equal(ap.json.email_status, 'FAILED');
    assert.match(ap.json.warning, /could not be emailed/);
    let row = (await call('GET', `/api/upload/${id}`, { token: tokens.admin })).json.upload;
    assert.equal(row.status, 'APPROVED');
    assert.equal(row.email_status, 'FAILED');

    n8n.fail = false;
    const retry = await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin });
    assert.equal(retry.status, 200);
    assert.equal(retry.json.email_status, 'SENT');
    row = (await call('GET', `/api/upload/${id}`, { token: tokens.admin })).json.upload;
    assert.equal(row.email_status, 'SENT');
});

test('rejection reason is shown to the school and a rejected upload cannot be approved', async () => {
    const id = (await uploadFile(tokens.s1, excel(goodRows))).json.upload_id;
    const rej = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'REJECTED', notes: 'Class 7 marks are missing' } });
    assert.equal(rej.status, 200);
    const mine = (await call('GET', '/api/uploads', { token: tokens.s1 })).json.uploads.find(u => u.upload_id === id);
    assert.equal(mine.status, 'REJECTED');
    assert.equal(mine.notes, 'Class 7 marks are missing');
    assert.equal((await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } })).status, 409);
});

test('deleting an upload removes its students and files', async () => {
    const { db } = require('../db');
    const id = (await uploadFile(tokens.s1, excel(goodRows))).json.upload_id;
    assert.equal((await db.getStudentsByUpload(id)).length, 2);
    assert.equal((await call('DELETE', `/api/upload/${id}`, { token: tokens.admin })).status, 200);
    assert.equal((await db.getStudentsByUpload(id)).length, 0);
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.admin })).status, 404);
});

test('server errors do not leak internals', async () => {
    const r = await call('POST', '/api/approve-upload', { token: tokens.admin, body: '{not json' });
    assert.equal(r.status, 400);
    assert.ok(!/at |\\|\//.test(r.json.error));
});
