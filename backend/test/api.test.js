// End-to-end API tests: run with `npm test` from backend/.
// Uses a temporary database and folders and a fake mail server; never touches real data.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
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
    TRUST_PROXY: '',
    ADMIN_EMAIL: 'admin@example.org',
    SMTP_HOST: '127.0.0.1',
    SMTP_SECURE: 'false',
    SMTP_USER: 'reports@example.org',
    SMTP_PASS: 'abcd efgh ijkl mnop',
    FRONTEND_URL: 'http://localhost:5173'
});

// ---------- Fake mail server (speaks just enough SMTP for Nodemailer) ----------
const smtp = { messages: [], logins: [], fail: false, badLogin: false };
const smtpServer = net.createServer(socket => {
    let buffer = '';
    let inData = false;
    let message = { from: null, to: [], data: '' };
    const reply = (line) => socket.write(line + '\r\n');
    reply('220 fake-smtp ready');
    socket.on('error', () => {});
    socket.on('data', chunk => {
        buffer += chunk.toString('latin1');
        let end;
        while ((end = buffer.indexOf('\r\n')) !== -1) {
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (inData) {
                if (line === '.') {
                    inData = false;
                    smtp.messages.push(message);
                    message = { from: null, to: [], data: '' };
                    reply('250 2.0.0 queued');
                } else {
                    message.data += (line.startsWith('..') ? line.slice(1) : line) + '\r\n';
                }
                continue;
            }
            const cmd = line.split(' ')[0].toUpperCase();
            if (cmd === 'EHLO' || cmd === 'HELO') reply('250-fake-smtp\r\n250-AUTH PLAIN\r\n250 8BITMIME');
            else if (cmd === 'AUTH') {
                const [, user, pass] = Buffer.from(line.split(' ')[2] || '', 'base64').toString().split('\0');
                smtp.logins.push({ user, pass });
                reply(smtp.badLogin ? '535 5.7.8 Username and Password not accepted' : '235 2.7.0 Accepted');
            } else if (cmd === 'MAIL') {
                message.from = line;
                reply(smtp.fail ? '451 4.3.0 Mail server temporarily unavailable' : '250 OK');
            } else if (cmd === 'RCPT') { message.to.push(line.replace(/^RCPT TO:<|>.*$/gi, '')); reply('250 OK'); }
            else if (cmd === 'DATA') { inData = true; reply('354 go ahead'); }
            else if (cmd === 'QUIT') { reply('221 bye'); socket.end(); }
            else reply('250 OK');
        }
    });
});

// Undoes the quoted-printable encoding Nodemailer uses for text and HTML parts
const decodeQP = (text) => text.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

async function waitForMail(match, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const found = smtp.messages.find(match);
        if (found) return found;
        await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Expected email did not arrive');
}

// The bytes of the first PDF attached to a raw message
function pdfAttachment(raw) {
    const at = raw.indexOf('Content-Type: application/pdf');
    if (at === -1) return null;
    const bodyStart = raw.indexOf('\r\n\r\n', at) + 4;
    const bodyEnd = raw.indexOf('\r\n--', bodyStart);
    return Buffer.from(raw.slice(bodyStart, bodyEnd).replace(/\s+/g, ''), 'base64');
}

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

// Uploads are made by NSF admins; the school defaults to SCH001
function uploadFile(token, buffer, { name = 'data.xlsx', schoolId = 'SCH001', keyId } = {}) {
    const form = new FormData();
    form.append('file', new Blob([buffer]), name);
    if (schoolId) form.append('school_id', schoolId);
    if (keyId) form.append('key_id', String(keyId));
    return call('POST', '/api/upload', { token, form });
}

function uploadKey(token, buffer, { name = 'Grade 7 test', className = '7' } = {}) {
    const form = new FormData();
    form.append('file', new Blob([buffer]), 'key.xlsx');
    form.append('name', name);
    form.append('class_name', className);
    return call('POST', '/api/answer-keys', { token, form });
}

async function download(token, urlPath) {
    const res = await fetch(BASE + urlPath, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), buffer: Buffer.from(await res.arrayBuffer()) };
}

const keyRows = [
    { 'Question ID': 'M1', Subject: 'Math', 'Skill / question': 'Adding fractions', 'Correct answer': 'B', Marks: 1 },
    { 'Question ID': 'M2', Subject: 'Math', 'Skill / question': 'Area of a rectangle', 'Correct answer': 'C', Marks: 2 },
    { 'Question ID': 'S1', Subject: 'Science', 'Skill / question': 'Parts of a plant', 'Correct answer': 'A/D', Marks: 1 }
];

const login = async (username, password) => (await call('POST', '/api/auth/login', { body: { username, password } })).json?.token;

const goodRows = [
    { student_name: 'Asha', class: '7', roll_number: '101', Maths: 40, Science: 70 },
    { student_name: 'Ravi', class: '7', roll_number: '205', Maths: 60, Science: 90 }
];

// ---------- Setup ----------
before(async () => {
    await new Promise(r => smtpServer.listen(0, '127.0.0.1', r));
    process.env.SMTP_PORT = String(smtpServer.address().port);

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
    require('../mailer').close();
    await new Promise(r => smtpServer.close(r));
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
        ['POST', '/api/uploads/bulk-delete', { upload_ids: [1] }], ['GET', '/api/users'], ['POST', '/api/upload/1/resend-email'],
        ['GET', '/api/delivery-status'], ['POST', '/api/schools', {}], ['PUT', '/api/schools/SCH001', {}], ['POST', '/api/upload/1/preview'],
        ['GET', '/api/schools/excel'], ['POST', '/api/schools/import']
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

test('schools cannot upload, and only see their own approved reports', async () => {
    assert.equal((await uploadFile(tokens.s1, excel(goodRows))).status, 403);

    const up = await uploadFile(tokens.admin, excel(goodRows));
    assert.equal(up.status, 200, up.text);
    const id = up.json.upload_id;
    const asAdmin = await call('GET', `/api/upload/${id}`, { token: tokens.admin });
    assert.equal(asAdmin.json.upload.school_id, 'SCH001');
    assert.equal(asAdmin.json.upload.uploaded_by, 'admin1');
    assert.ok(!('file_path' in asAdmin.json.upload));

    // Not approved yet: invisible to the school itself, and always to other schools
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.s1 })).status, 404);
    assert.equal((await call('GET', `/api/report-data/${id}`, { token: tokens.s1 })).status, 404);
    assert.ok(!(await call('GET', '/api/uploads', { token: tokens.s1 })).json.uploads.some(u => u.upload_id === id));
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.s2 })).status, 404);
    const list = await call('GET', '/api/uploads', { token: tokens.s2 });
    assert.ok(list.json.uploads.every(u => u.school_id === 'SCH002'));

    // School accounts see only their own school's name, not the list with emails
    const schools = await call('GET', '/api/schools', { token: tokens.s2 });
    assert.deepEqual(schools.json.schools.map(s => s.school_id), ['SCH002']);
    assert.equal(schools.json.schools[0].principal_email, undefined);
    assert.equal((await call('POST', '/api/schools', { token: tokens.s1, body: {} })).status, 403);
    assert.equal((await call('GET', '/api/delivery-status', { token: tokens.s1 })).status, 403);
    assert.equal((await call('POST', `/api/upload/${id}/preview`, { token: tokens.s1 })).status, 403);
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
        const r = await uploadFile(tokens.admin, excel(rows));
        assert.equal(r.status, 400, JSON.stringify(rows));
        assert.match(r.json.details.join(' | '), expected);
    }
    // Same roll number in different classes is fine
    const ok = await uploadFile(tokens.admin, excel([
        { student_name: 'A', class: '6', roll_number: '1', Maths: 5 },
        { student_name: 'B', class: '7', roll_number: '1', Maths: 6 }
    ]));
    assert.equal(ok.status, 200, ok.text);
});

test('non-Excel content and unknown schools are refused without leaving files', async () => {
    const before = fs.readdirSync(process.env.UPLOAD_DIR).length;
    assert.equal((await uploadFile(tokens.admin, Buffer.from('not excel'), { name: 'x.xlsx' })).status, 400);
    assert.equal((await uploadFile(tokens.admin, excel(goodRows), { name: 'x.csv' })).status, 400);
    assert.equal((await uploadFile(tokens.admin, excel(goodRows), { schoolId: 'NOPE' })).status, 404);
    assert.equal((await uploadFile(tokens.admin, excel([{ foo: 1 }]))).status, 400);
    assert.equal(fs.readdirSync(process.env.UPLOAD_DIR).length, before);
    for (const f of fs.readdirSync(process.env.UPLOAD_DIR)) assert.match(f, /^[0-9a-f-]{36}\.xlsx?$/);
});

test('uploads without scores succeed with a warning', async () => {
    const r = await uploadFile(tokens.admin, excel([{ student_name: 'A', roll_number: '1', remarks: 'good' }]));
    assert.equal(r.status, 200);
    assert.match(r.json.warnings.join(' '), /No columns with numeric scores/);
});

test('report data averages only score columns, never roll numbers or class', async () => {
    const up = await uploadFile(tokens.admin, excel(goodRows));
    const report = (await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.admin })).json.report;
    assert.deepEqual(report.subjects.map(s => s.name).sort(), ['Maths', 'Science']);
    assert.deepEqual(report.subjects.map(s => s.mean), [50, 80]);
    // Overall: the mean of each student's subjects (55 and 75)
    assert.equal(report.overall.mean, 65);
    assert.deepEqual(report.students.map(s => s.roll), ['101', '205']);
});

test('template layout: Student Data sheet is used, Question ID row and empty formula rows are skipped', async () => {
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([['How to fill in this file']]), 'How to fill');
    xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([
        ['ROLL NO', 'NAME', 'CLASS', 'Math %', 'Q1', 'Q2'],
        ['Question ID', 'Question codes: leave this row as it is', '', '', 'M1', 'M2'],
        [1, 'Anitha K', '7-A', 50, 1, 0],
        [1, 'Salma B', '7-B', 100, 1, 1],
        ['', '', '', '', '', ''], // template row below the last student; its formula gives ""
        ['', '', '', '', '', '']
    ]), 'Student Data');
    const up = await uploadFile(tokens.admin, xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.total_students, 2);
    assert.deepEqual(up.json.warnings, []);
    const report = (await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.admin })).json.report;
    assert.deepEqual(report.subjects.map(s => s.name).sort(), ['Math %', 'Q1', 'Q2']);
});

// ---------- Answer keys ----------

test('answer key template: admins only, with the sample questions and instructions', async () => {
    assert.equal((await download(tokens.s1, '/api/templates/answer-key')).status, 403);
    const t = await download(tokens.admin, '/api/templates/answer-key');
    assert.equal(t.status, 200);
    assert.match(t.type, /spreadsheetml/);
    const wb = xlsx.read(t.buffer);
    // One sheet per grade; the sheet name gives the grade
    assert.deepEqual(wb.SheetNames, ['Grade 6', 'Grade 7', 'Grade 8', 'How to fill']);
    const rows = xlsx.utils.sheet_to_json(wb.Sheets['Grade 7']);
    // 60 questions, 20 per subject
    assert.equal(rows.length, 60);
    for (const subject of ['Math', 'Science', 'English']) assert.equal(rows.filter(r => r.Subject === subject).length, 20);
    assert.deepEqual(Object.keys(rows[0]), ['Question ID', 'Subject', 'Learning outcome', 'Marks']);
    // Uploaded as it is, it is refused: the correct answers are still empty
    const up = await uploadKey(tokens.admin, t.buffer);
    assert.equal(up.status, 400);
    assert.match(up.json.details[0], /^Row 2 \(Grade 6 sheet\): M1 has no correct answer/);
});

test('answer keys with problems are refused with a list of rows to fix', async () => {
    const bad = [
        { 'Question ID': 'M1', Subject: 'Math', 'Correct answer': 'B' },
        { 'Question ID': 'm1', Subject: 'Math', 'Correct answer': 'Z' },
        { 'Question ID': 'M3', Subject: '', 'Correct answer': 'A', Marks: -1 }
    ];
    const up = await uploadKey(tokens.admin, excel(bad));
    assert.equal(up.status, 400);
    const text = up.json.details.join('\n');
    assert.match(text, /Question ID m1 already appears in row 2/);
    assert.match(text, /"Z" must be A, B, C, D or E/);
    assert.match(text, /M3 has no subject/);
    assert.match(text, /M3 marks must be a number above 0/);
    assert.equal((await uploadKey(tokens.admin, excel(keyRows), { name: '' })).status, 400);
    assert.equal((await uploadKey(tokens.s1, excel(keyRows))).status, 403);
});

test('schools answer with options; the server marks them with the key', async () => {
    const created = await uploadKey(tokens.admin, excel(keyRows));
    assert.equal(created.status, 200, created.text);
    const key = created.json.answer_key;
    assert.equal(key.question_count, 3);
    assert.deepEqual(key.subjects, ['Math', 'Science']);
    // Saved, with a warning that NSF tests have 20 questions per subject
    assert.match(created.json.warnings.join(' '), /20 questions per subject, but Math has 2, Science has 1/);

    // Schools see the test but not its correct answers
    const list = await call('GET', '/api/answer-keys', { token: tokens.s1 });
    const seen = list.json.answer_keys.find(k => k.key_id === key.key_id);
    assert.equal(seen.name, 'Grade 7 test');
    assert.equal(seen.questions, undefined);
    assert.equal((await call('GET', `/api/answer-keys/${key.key_id}`, { token: tokens.s1 })).status, 403);

    // The school's template for this test: codes as headings in row 1, students from row 2, no answers in it
    const t = await download(tokens.s1, `/api/answer-keys/${key.key_id}/template`);
    assert.equal(t.status, 200);
    assert.match(t.disposition, /Grade 7 test - answer sheet\.xlsx/);
    const wb = xlsx.read(t.buffer);
    assert.deepEqual(wb.SheetNames, ['Student Data', 'How to fill']);
    const sheet = wb.Sheets['Student Data'];
    const top = xlsx.utils.sheet_to_json(sheet, { header: 1 }).slice(0, 2);
    assert.deepEqual(top[0], ['ROLL NO', 'NAME', 'CLASS', 'M1', 'M2', 'S1']);
    assert.ok(!(top[1] || []).some(v => String(v ?? '').trim()), 'row 2 is for students: learning outcomes stay in the answer key');
    assert.ok(!t.buffer.toString('latin1').includes('A/D'));

    // Fill the downloaded template and upload it
    xlsx.utils.sheet_add_aoa(sheet, [
        [1, 'Anitha K', '7-A', 'b', 'C', 'D'],   // all right (S1 accepts A or D; lower case is fine)
        [2, 'Ravi Teja', '7-A', 'A', 'C', ''],   // M1 wrong, M2 right (2 marks), S1 not answered
        [1, 'Salma B', '7-B', '', '', '']        // nothing answered
    ], { origin: 'A2' });
    const up = await uploadFile(tokens.admin, xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }), { keyId: key.key_id });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.total_students, 3);
    assert.match(up.json.warnings.join(' '), /1 student has no answers filled in \(row 4\); they are counted as absent/);

    const stored = await call('GET', `/api/upload/${up.json.upload_id}`, { token: tokens.admin });
    const [anitha, ravi, salma] = stored.json.students.map(s => JSON.parse(s.response_data));
    assert.equal(anitha['Math %'], 100);
    assert.equal(anitha['% Score'], 100);
    assert.equal(ravi['Math %'], 66.7);
    assert.equal(ravi['Science %'], 0);
    assert.equal(ravi['% Score'], 50);
    assert.equal(ravi['M1 · Adding fractions'], 0);
    assert.equal(ravi['M2 · Area of a rectangle'], 100);
    // A blank sheet is absent: no score, rather than 0
    assert.equal(salma['% Score'], null);

    // The report card: absent students are left out of every average
    const report = (await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.admin })).json.report;
    assert.equal(report.mode, 'key');
    assert.deepEqual(report.participation, { listed: 3, assessed: 2, absent: 1 });
    assert.equal(report.overall.mean, 75);
    assert.deepEqual(report.subjects.map(s => [s.name, s.mean]), [['Math', 83.4], ['Science', 50]]);
    const m1 = report.questions.find(q => q.code === 'M1');
    assert.equal(m1.pct_correct, 50);
    assert.deepEqual(m1.top_wrong, { option: 'A', pct: 50 });
    assert.equal(report.students.find(s => s.name === 'Salma B').absent, true);
    assert.equal(report.benchmark, null); // fewer than 3 schools took this test

    const listed = (await call('GET', '/api/uploads', { token: tokens.admin })).json.uploads.find(u => u.upload_id === up.json.upload_id);
    assert.equal(listed.key_name, 'Grade 7 test');

    // Wrong options and missing columns are refused
    const wrong = await uploadFile(tokens.admin, excel([{ 'ROLL NO': 1, NAME: 'A', CLASS: '7', M1: 'X', M2: 'C', S1: 'A' }]), { keyId: key.key_id });
    assert.equal(wrong.status, 400);
    assert.match(wrong.json.details[0], /Row 2: M1 has "X"; enter A, B, C or D/);
    const missing = await uploadFile(tokens.admin, excel([{ 'ROLL NO': 1, NAME: 'A', M1: 'B' }]), { keyId: key.key_id });
    assert.match(missing.json.details[0], /question columns are missing: M2, S1/);
    assert.equal((await uploadFile(tokens.admin, excel(goodRows), { keyId: 99999 })).status, 404);

    // A question nobody answered is still a column that is present, not a missing one
    const aoa = (rows) => { const b = xlsx.utils.book_new(); xlsx.utils.book_append_sheet(b, xlsx.utils.aoa_to_sheet(rows), 'Student Data'); return xlsx.write(b, { type: 'buffer', bookType: 'xlsx' }); };
    const unanswered = await uploadFile(tokens.admin, aoa([['ROLL NO', 'NAME', 'CLASS', 'M1', 'M2', 'S1'], [7, 'Kiran', '7-C', 'B', 'C']]), { keyId: key.key_id });
    assert.equal(unanswered.status, 200, unanswered.text);
    assert.equal((await call('DELETE', `/api/upload/${unanswered.json.upload_id}`, { token: tokens.admin })).status, 200);

    // A key that marked uploads cannot be deleted until they are
    assert.equal((await call('DELETE', `/api/answer-keys/${key.key_id}`, { token: tokens.admin })).status, 409);
    assert.equal((await call('DELETE', `/api/upload/${up.json.upload_id}`, { token: tokens.admin })).status, 200);
    assert.equal((await call('DELETE', `/api/answer-keys/${key.key_id}`, { token: tokens.s1 })).status, 403);
    assert.equal((await call('DELETE', `/api/answer-keys/${key.key_id}`, { token: tokens.admin })).status, 200);
});

test('timestamps are sent as UTC ISO strings', async () => {
    const list = await call('GET', '/api/uploads', { token: tokens.admin });
    assert.match(list.json.uploads[0].uploaded_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

// ---------- Approval, PDF and email ----------

test('approval makes a PDF, emails it to the principal and marks the upload completed', { timeout: 120000 }, async () => {
    const payload = '<img src=x onerror="document.title=\'XSS\'">';
    const up = await uploadFile(tokens.admin, excel([...goodRows, { student_name: payload, class: '7', roll_number: '9', Maths: 50, [payload]: payload }]));
    const id = up.json.upload_id;
    smtp.fail = false;

    const ap = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    assert.equal(ap.status, 200, ap.text);
    assert.equal(ap.json.email_status, 'SENT');
    assert.equal(ap.json.status, 'COMPLETED');
    assert.equal(ap.json.warning, null);

    const mail = await waitForMail(m => m.to.includes('principal.sch001@example.org') && m.data.includes(`Report_Green_Valley_High_School_${id}.pdf`));
    const body = decodeQP(mail.data);
    assert.match(body, /Subject: Your school report card - Green Valley High School/);
    // A greeting only: the numbers are in the report card, explained by the attached guide
    assert.match(body, /Warm greetings from NorthSouth Foundation/);
    assert.ok(!/Students:|Report number/.test(body), 'the email does not repeat numbers from the report');
    assert.match(mail.data, /filename="?How_to_read_your_report_card\.pdf"?/);
    assert.equal((mail.data.match(/Content-Type: application\/pdf/g) || []).length, 2);
    assert.match(body, /From: "?NSF School Reports"? <reports@example\.org>/);
    // Gmail app passwords are shown with spaces; they are sent without
    assert.deepEqual(smtp.logins.at(-1), { user: 'reports@example.org', pass: 'abcdefghijklmnop' });
    assert.equal(pdfAttachment(mail.data).subarray(0, 5).toString(), '%PDF-');
    // The server is only on this computer, so no download link is put in the email
    assert.ok(!body.includes('generated-reports'));

    const done = await call('GET', `/api/upload/${id}`, { token: tokens.admin });
    assert.equal(done.json.upload.status, 'COMPLETED');
    assert.equal(done.json.upload.email_status, 'SENT');
    assert.equal(done.json.upload.reviewed_by, 'admin1');
    assert.match(done.json.upload.delivered_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    // Once approved, the school can see it and download its report card
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.s1 })).status, 200);
    assert.equal((await download(tokens.s1, `/generated-reports/report_${id}.pdf`)).status, 200);
    const guide = await download(tokens.s1, `/generated-reports/guide_${id}.pdf`);
    assert.equal(guide.status, 200);
    assert.equal(guide.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await download(tokens.s2, `/generated-reports/guide_${id}.pdf`)).status, 404);
    // The snapshot report card is made on first download, for the same people
    const snapshot = await download(tokens.admin, `/generated-reports/snapshot_${id}.pdf`);
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await download(tokens.s1, `/generated-reports/snapshot_${id}.pdf`)).status, 200);
    assert.equal((await download(tokens.s2, `/generated-reports/snapshot_${id}.pdf`)).status, 404);
    // One grade: one report card, so no school summary or grade cards
    const files = await call('GET', `/api/upload/${id}/report-files`, { token: tokens.s1 });
    assert.equal(files.status, 200);
    assert.equal(files.json.several, false);
    assert.deepEqual(files.json.files.map(f => f.file), [`snapshot_${id}.pdf`, `guide_${id}.pdf`, `report_${id}.pdf`]);
    assert.equal((await call('GET', `/api/upload/${id}/report-files`, { token: tokens.s2 })).status, 404);
    assert.equal((await download(tokens.admin, `/generated-reports/summary_${id}.pdf`)).status, 404);
    assert.equal((await download(tokens.admin, `/generated-reports/grade_${id}_0.pdf`)).status, 404);

    // Signed download links work without a login, and only for their own PDF
    const auth = require('../auth');
    const link = `/generated-reports/report_${id}.pdf?token=${auth.issueDownloadToken(id)}`;
    const pdf = await download(null, link);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await download(null, link.replace(`report_${id}`, `report_${id + 1}`))).status, 401);
    assert.equal((await call('GET', `/generated-reports/report_${id}.pdf`)).status, 401);
    assert.equal((await call('GET', `/generated-reports/report_${id}.pdf`, { token: tokens.s2 })).status, 404);

    // Approving twice, or emailing again, is refused; the old n8n callback is gone
    assert.equal((await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } })).status, 409);
    assert.equal((await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin })).status, 409);
    assert.equal((await call('POST', '/api/complete-upload', { body: { upload_id: id } })).status, 404);
});

test('report page shows uploaded HTML as text, under a strict CSP', { timeout: 60000 }, async () => {
    const payload = '<img src=x onerror="document.title=\'XSS\'">';
    const id = (await uploadFile(tokens.admin, excel([{ student_name: payload, roll_number: '1', Maths: 5, [payload]: payload }]))).json.upload_id;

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

test('when email fails the admin is told why, and can retry', { timeout: 120000 }, async () => {
    const id = (await uploadFile(tokens.admin, excel(goodRows))).json.upload_id;
    const row = async () => (await call('GET', `/api/upload/${id}`, { token: tokens.admin })).json.upload;

    // Mail server refuses the message
    smtp.fail = true;
    const ap = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    smtp.fail = false;
    assert.equal(ap.status, 200);
    assert.equal(ap.json.email_status, 'FAILED');
    assert.equal(ap.json.status, 'APPROVED');
    assert.match(ap.json.warning, /could not be emailed.*temporarily unavailable/);
    assert.equal((await row()).status, 'APPROVED');
    assert.equal((await row()).email_status, 'FAILED');

    // Wrong Gmail app password
    smtp.badLogin = true;
    const bad = await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin });
    smtp.badLogin = false;
    assert.equal(bad.json.email_status, 'FAILED');
    assert.match(bad.json.warning, /Gmail refused the login/);

    // Email not set up at all
    const user = process.env.SMTP_USER;
    delete process.env.SMTP_USER;
    const off = await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin });
    process.env.SMTP_USER = user;
    assert.equal(off.json.email_status, 'SKIPPED');
    assert.match(off.json.warning, /email is not set up/);
    assert.equal((await row()).email_status, 'SKIPPED');

    const retry = await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin });
    assert.equal(retry.status, 200);
    assert.equal(retry.json.email_status, 'SENT');
    assert.equal((await row()).status, 'COMPLETED');
    assert.equal((await row()).email_status, 'SENT');
});

test('a rejected upload keeps its reason, is hidden from the school and cannot be approved', async () => {
    const id = (await uploadFile(tokens.admin, excel(goodRows))).json.upload_id;
    const rej = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'REJECTED', notes: 'Class 7 marks are missing' } });
    assert.equal(rej.status, 200);
    const row = (await call('GET', '/api/uploads', { token: tokens.admin })).json.uploads.find(u => u.upload_id === id);
    assert.equal(row.status, 'REJECTED');
    assert.equal(row.notes, 'Class 7 marks are missing');
    assert.ok(!(await call('GET', '/api/uploads', { token: tokens.s1 })).json.uploads.some(u => u.upload_id === id));
    assert.equal((await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } })).status, 409);
});

test('deleting an upload removes its students and files', async () => {
    const { db } = require('../db');
    const id = (await uploadFile(tokens.admin, excel(goodRows))).json.upload_id;
    assert.equal((await db.getStudentsByUpload(id)).length, 2);
    assert.equal((await call('DELETE', `/api/upload/${id}`, { token: tokens.admin })).status, 200);
    assert.equal((await db.getStudentsByUpload(id)).length, 0);
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.admin })).status, 404);
});

// ---------- Schools and delivery status ----------

test('admins add and edit schools; bad details are refused', async () => {
    const add = (body) => call('POST', '/api/schools', { token: tokens.admin, body });
    const bad = await add({ school_id: 'x', school_name: '', principal_email: 'not-an-email' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.details.length, 3);
    assert.equal((await add({ school_id: 'SCH001', school_name: 'Copy', principal_email: 'a@example.org' })).status, 409);

    const ok = await add({ school_id: 'sch009', school_name: 'Hill Top School', principal_email: 'hm.hilltop@example.org', district: 'East District' });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.school.school_id, 'SCH009');

    const edit = await call('PUT', '/api/schools/SCH009', { token: tokens.admin, body: { school_name: 'Hill Top High School', principal_email: 'principal.hilltop@example.org' } });
    assert.equal(edit.status, 200, edit.text);
    assert.equal(edit.json.school.principal_email, 'principal.hilltop@example.org');
    assert.equal((await call('PUT', '/api/schools/NOPE', { token: tokens.admin, body: { school_name: 'X', principal_email: 'x@example.org' } })).status, 404);

    const all = await call('GET', '/api/schools', { token: tokens.admin });
    assert.equal(all.json.schools.find(s => s.school_id === 'SCH009').principal_email, 'principal.hilltop@example.org');
});

test('schools keep a UDISE code, contact name and contact number', async () => {
    const add = (body) => call('POST', '/api/schools', { token: tokens.admin, body });
    const details = {
        school_id: 'SCH011', school_name: 'Lake View School', principal_email: 'hm.lakeview@example.org',
        udise_code: '3612 3456 789', contact_name: 'K. Lakshmi', phone: '+91 98765 43210', district: 'Hyderabad'
    };
    const ok = await add(details);
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.school.udise_code, '36123456789'); // spaces dropped
    assert.equal(ok.json.school.contact_name, 'K. Lakshmi');
    assert.equal(ok.json.school.phone, '+91 98765 43210');

    // UDISE must be 11 digits and belong to one school; the phone must look like a phone number
    const badUdise = await add({ ...details, school_id: 'SCH012', udise_code: '12345' });
    assert.equal(badUdise.status, 400);
    assert.match(badUdise.json.error, /11 digits/);
    const taken = await add({ ...details, school_id: 'SCH012' });
    assert.equal(taken.status, 409);
    assert.match(taken.json.error, /already belongs to Lake View School/);
    assert.equal((await add({ ...details, school_id: 'SCH012', udise_code: '', phone: '12345' })).status, 400);
    assert.equal((await add({ ...details, school_id: 'SCH012', udise_code: '', phone: 'call me' })).status, 400);

    // Editing keeps the code with its own school, and optional fields can be cleared
    const edit = await call('PUT', '/api/schools/SCH011', { token: tokens.admin, body: { ...details, contact_name: '', phone: '040 2345 6789' } });
    assert.equal(edit.status, 200, edit.text);
    assert.equal(edit.json.school.contact_name, null);
    assert.equal(edit.json.school.phone, '040 2345 6789');

    const listed = (await call('GET', '/api/schools', { token: tokens.admin })).json.schools.find(s => s.school_id === 'SCH011');
    assert.equal(listed.udise_code, '36123456789');
    // A school account sees only its own name, never other schools' contacts
    const own = (await call('GET', '/api/schools', { token: tokens.s1 })).json.schools;
    assert.equal(own.length, 1);
    assert.equal(own[0].phone, undefined);
});

test('delivery status shows each school, and the date its report card was delivered', { timeout: 120000 }, async () => {
    await call('POST', '/api/schools', { token: tokens.admin, body: { school_id: 'SCH010', school_name: 'River Side School', principal_email: 'hm.riverside@example.org' } });
    const status = async () => (await call('GET', '/api/delivery-status', { token: tokens.admin })).json;
    const rowOf = async () => (await status()).schools.find(s => s.school_id === 'SCH010');

    assert.equal((await rowOf()).state, 'NOT_UPLOADED');
    const id = (await uploadFile(tokens.admin, excel(goodRows), { schoolId: 'SCH010' })).json.upload_id;
    assert.equal((await rowOf()).state, 'WAITING');

    // Approved while email is off: approved, not delivered
    const user = process.env.SMTP_USER;
    delete process.env.SMTP_USER;
    await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    process.env.SMTP_USER = user;
    const approved = await rowOf();
    assert.equal(approved.state, 'NOT_EMAILED');
    assert.equal(approved.delivered_at, null);
    assert.ok(approved.approved_at);

    await call('POST', `/api/upload/${id}/resend-email`, { token: tokens.admin });
    const delivered = await rowOf();
    assert.equal(delivered.state, 'DELIVERED');
    assert.equal(delivered.upload_id, id);
    assert.match(delivered.delivered_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    const all = await status();
    assert.equal(all.total, all.schools.length);
    assert.equal(Object.values(all.counts).reduce((a, b) => a + b, 0), all.total);
    // Delivered schools come first
    assert.equal(all.schools[0].state, 'DELIVERED');
    // Narrowed to a test nobody took: every school is still listed, none uploaded
    const none = (await call('GET', '/api/delivery-status?key_id=99999', { token: tokens.admin })).json;
    assert.equal(none.counts.NOT_UPLOADED, none.total);
    assert.equal((await call('GET', '/api/delivery-status?key_id=abc', { token: tokens.admin })).status, 400);
});

test('admins can preview a report card before approving it', { timeout: 120000 }, async () => {
    const id = (await uploadFile(tokens.admin, excel(goodRows))).json.upload_id;
    // The guide and detailed report are made on first download, even before a preview
    const early = await download(tokens.admin, `/generated-reports/guide_${id}.pdf`);
    assert.equal(early.status, 200);
    assert.equal(early.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await call('POST', `/api/upload/${id}/preview`, { token: tokens.admin })).status, 200);
    const pdf = await download(tokens.admin, `/generated-reports/report_${id}.pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-');
    // The school cannot see it until it is approved
    assert.equal((await download(tokens.s1, `/generated-reports/report_${id}.pdf`)).status, 404);
    await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'REJECTED' } });
    // Rejecting removes the previewed PDFs
    assert.equal(fs.readdirSync(process.env.REPORTS_DIR).filter(n => new RegExp(`_${id}(_\\d+)?\\.pdf$`).test(n)).length, 0);
    assert.equal((await call('POST', `/api/upload/${id}/preview`, { token: tokens.admin })).status, 409);
});

test('schools list downloads as Excel and imports back: adds, updates, all or nothing', async () => {
    const importFile = (buffer, token = tokens.admin) => {
        const form = new FormData();
        form.append('file', new Blob([buffer]), 'schools.xlsx');
        return call('POST', '/api/schools/import', { token, form });
    };
    const sheet = (rows) => {
        const wb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet([{ Note: 'instructions' }]), 'How to fill');
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(rows), 'Schools');
        return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    };

    // The download has every school, in the layout the import reads
    const file = await download(tokens.admin, '/api/schools/excel');
    assert.equal(file.status, 200);
    assert.match(file.disposition, /NSF schools list\.xlsx/);
    const listed = xlsx.utils.sheet_to_json(xlsx.read(file.buffer).Sheets.Schools);
    assert.deepEqual(Object.keys(listed[0]).slice(0, 2), ['School ID', 'School name']);
    assert.ok(listed.some(r => r['School ID'] === 'SCH011' && r['UDISE code'] === '36123456789'));
    assert.equal((await download(tokens.s1, '/api/schools/excel')).status, 403);

    // One bad row: nothing is saved, and every problem is listed by row
    const bad = await importFile(sheet([
        { 'School ID': 'SCH020', 'School name': 'New Town School', 'UDISE code': '36120000001', 'Contact name': 'R. Rao', 'Contact number': '9876500001', 'Email ID': 'hm.newtown@example.org' },
        { 'School ID': 'SCH021', 'School name': '', 'UDISE code': '123', 'Email ID': 'nope' },
        { 'School ID': 'SCH022', 'School name': 'Old Town School', 'UDISE code': '36123456789', 'Email ID': 'hm.oldtown@example.org' }
    ]));
    assert.equal(bad.status, 400);
    assert.ok(bad.json.details.some(d => /^Row 3: Please enter the school name/.test(d)));
    assert.ok(bad.json.details.some(d => /^Row 3: The UDISE code must be exactly 11 digits/.test(d)));
    assert.ok(bad.json.details.some(d => /^Row 4: UDISE code 36123456789 already belongs to Lake View School/.test(d)));
    assert.equal((await call('GET', '/api/schools', { token: tokens.admin })).json.schools.some(s => s.school_id === 'SCH020'), false);

    // Good file: one new school, one update (a number from Excel and an empty contact keep working)
    const good = await importFile(sheet([
        { 'School ID': 'sch020', 'School name': 'New Town School', 'UDISE code': 36120000001, 'Contact name': 'R. Rao', 'Contact number': 9876500001, 'Email ID': 'hm.newtown@example.org', District: 'Warangal' },
        { 'School ID': 'SCH011', 'School name': 'Lake View High School', 'UDISE code': '', 'Contact name': '', 'Contact number': '', 'Email ID': 'principal.lakeview@example.org' }
    ]));
    assert.equal(good.status, 200, good.text);
    assert.equal(good.json.created, 1);
    assert.equal(good.json.updated, 1);
    const schools = (await call('GET', '/api/schools', { token: tokens.admin })).json.schools;
    const added = schools.find(s => s.school_id === 'SCH020');
    assert.equal(added.udise_code, '36120000001');
    assert.equal(added.phone, '9876500001');
    const updated = schools.find(s => s.school_id === 'SCH011');
    assert.equal(updated.school_name, 'Lake View High School');
    assert.equal(updated.udise_code, '36123456789'); // empty cell kept the saved code
    assert.equal(updated.phone, '040 2345 6789');

    // Two schools can swap UDISE codes in one file
    const swap = await importFile(sheet([
        { 'School ID': 'SCH011', 'School name': 'Lake View High School', 'UDISE code': '36120000001', 'Email ID': 'principal.lakeview@example.org' },
        { 'School ID': 'SCH020', 'School name': 'New Town School', 'UDISE code': '36123456789', 'Email ID': 'hm.newtown@example.org' }
    ]));
    assert.equal(swap.status, 200, swap.text);

    // Missing columns, a duplicate row, schools and non-Excel files are refused
    const noEmail = await importFile(sheet([{ 'School ID': 'SCH030', 'School name': 'X' }]));
    assert.equal(noEmail.status, 400);
    assert.match(noEmail.json.details[0], /Email ID/);
    const twice = await importFile(sheet([
        { 'School ID': 'SCH031', 'School name': 'A', 'Email ID': 'a@example.org' },
        { 'School ID': 'SCH031', 'School name': 'B', 'Email ID': 'b@example.org' }
    ]));
    assert.match(twice.json.details[0], /also on row 2/);
    assert.equal((await importFile(sheet([{ 'School ID': 'SCH032', 'School name': 'A', 'Email ID': 'a@example.org' }]), tokens.s1)).status, 403);
    assert.equal((await importFile(Buffer.from('not excel'))).status, 400);
});

// ---------- Report card numbers ----------

test('report card: absent left out, O to D grades, SD, NSF average only with 3+ schools, wrong-answer hints', () => {
    const { buildReport, median, bandFor, standardDeviation, BANDS } = require('../report-stats');
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    // Graded on the whole-number % the report prints: 29.5 prints as 30% (C), 90.4 as 90% (A+), 90.5 as 91% (O)
    assert.deepEqual([0, 29.4, 29.5, 39.4, 40, 49.6, 59.9, 69, 79.4, 90, 90.4, 90.5, 100].map(k => BANDS.find(b => b.key === bandFor(k)).grade),
        ['D', 'D', 'C', 'C', 'C+', 'B', 'B+', 'B+', 'A', 'A+', 'A+', 'O', 'O']);
    assert.equal(bandFor(null), null);
    // Sample SD, as Excel's STDEV.S
    assert.equal(Math.round(standardDeviation([2, 4, 4, 4, 5, 5, 7, 9]) * 1000) / 1000, 2.138);
    assert.equal(standardDeviation([50]), null);

    const key = {
        name: 'Test', class_name: '7',
        questions: [
            { code: 'M1', subject: 'Math', skill: 'Fractions', correct: ['A'], marks: 1 },
            { code: 'M2', subject: 'Math', skill: 'Angles', correct: ['B'], marks: 1 },
            { code: 'E1', subject: 'English', skill: 'Verbs', correct: ['C'], marks: 1 },
            { code: 'E2', subject: 'English', skill: 'Idioms', correct: ['D'], marks: 1 }
        ]
    };
    const student = (cls, roll, answers) => ({ class: cls, roll_number: String(roll), student_name: `S${roll}`, answers: JSON.stringify(answers) });
    const students = [
        student('7-A', 1, { M1: 'A', M2: 'B', E1: 'C', E2: 'D' }), // 100
        student('7-A', 2, { M1: 'A', M2: 'C', E1: 'C', E2: 'A' }), // 50
        student('7-B', 1, { M1: 'C', M2: 'C', E1: 'C', E2: 'A' }), // 25
        student('7-B', 2, { M1: 'C', M2: 'C', E1: 'A', E2: 'A' }), // 0
        student('7-B', 3, {})                                      // absent
    ];
    const upload = { school_id: 'SCH001', school_name: 'Green Valley', district: 'North' };
    const peer = (answers) => ({ school_id: 'X', students: [student('7', 1, answers)] });

    const r = buildReport({ upload, students, key, peers: [peer({ M1: 'A' })], reportDate: '1 Jan 2027' });
    assert.deepEqual(r.participation, { listed: 5, assessed: 4, absent: 1 });
    assert.equal(r.overall.mean, 43.8);
    assert.equal(r.overall.median, 37.5);
    // Scores 100, 50, 25, 0: two D, one B, one O (lowest grade first)
    assert.deepEqual(r.overall.bands.map(b => `${b.grade}:${b.count}`), ['D:2', 'C:0', 'C+:0', 'B:1', 'B+:0', 'A:0', 'A+:0', 'O:1']);
    assert.equal(r.overall.sd, 42.7);
    assert.equal(r.overall.band, 'c_plus', 'the school average 43.8% is a C+');
    assert.deepEqual(r.subjects.map(s => `${s.name} ${s.mean} sd ${s.sd}`), ['Math 37.5 sd 47.9', 'English 50 sd 40.8']);
    assert.deepEqual(r.students[0].grades, { Math: 'o', English: 'o' });
    assert.ok(!r.findings.some(f => /spread|close together/.test(f)), 'no spread sentence for fewer than 5 students');
    const six = [...students, student('7-B', 4, { M1: 'A', M2: 'B', E1: 'C', E2: 'D' }), student('7-B', 5, { M1: 'C', M2: 'C', E1: 'A', E2: 'A' })];
    const spread = buildReport({ upload, students: six, key, reportDate: '1 Jan 2027' });
    assert.ok(spread.findings.some(f => f.startsWith('Scores are widely spread (standard deviation 46 points; most students scored between 0% and 92%)')), spread.findings.join('\n'));
    const even = buildReport({ upload, key, reportDate: '1 Jan 2027', students: Array.from({ length: 6 }, (_, i) => student('7', i, { M1: 'A', M2: 'B', E1: 'C', E2: 'A' })) });
    assert.ok(even.findings.some(f => f.startsWith('Scores are close together (standard deviation 0 points; nearly everyone scored about 75%)')), even.findings.join('\n'));
    assert.ok(r.findings.some(f => f.includes('got grade B or above (50% or more), and 1 of them A+ or O')), r.findings.join('\n'));
    assert.equal(r.benchmark, null, 'two schools are not enough for a comparison');
    assert.deepEqual(r.students.map(s => `${s.class}/${s.roll}`), ['7-A/1', '7-A/2', '7-B/1', '7-B/2', '7-B/3']);
    assert.equal(r.students[4].overall, null);

    // M2: 25% right, 3 of 4 chose C. With only 4 students that is not clearly more than luck,
    // so it is not called a misunderstanding (it would be with 40 students: see the next test)
    const m2 = r.questions.find(q => q.code === 'M2');
    assert.equal(m2.pct_correct, 25);
    assert.deepEqual(m2.top_wrong, { option: 'C', pct: 75 });
    assert.equal(m2.misunderstood, false);
    assert.equal(r.questions.find(q => q.code === 'E1').misunderstood, false);
    assert.match(r.findings.join(' '), /4 of 5 students took the test/);
    // 7-A (75%) vs 7-B (12.5%): a clear gap, so it is mentioned
    assert.equal(r.top_class, '7-A');

    const withPeers = buildReport({ upload, students, key, peers: [peer({ M1: 'A' }), peer({ M1: 'A', M2: 'B' })], reportDate: '1 Jan 2027' });
    // School averages 43.8, 25 and 50: each school counts once
    assert.deepEqual(withPeers.benchmark && { schools: withPeers.benchmark.schools, mean: withPeers.benchmark.mean }, { schools: 3, mean: 39.6 });
    assert.match(withPeers.findings.join(' '), /4 points above the average of the 3 NSF schools/);
});

// ---------- Very low scores ----------

// 40 students, 12 questions (4 per subject), options A-D; build(i) gives student i's answers
function lowKey() {
    const questions = [];
    for (const [prefix, subject] of [['M', 'Math'], ['S', 'Science'], ['E', 'English']]) {
        for (let i = 1; i <= 4; i++) questions.push({ code: `${prefix}${i}`, subject, skill: `${subject} skill ${i}`, correct: ['A'], marks: 1 });
    }
    return { name: 'Low test', class_name: '7', questions };
}
const lowStudents = (build) => Array.from({ length: 40 }, (_, i) => ({
    class: i < 20 ? '7-A' : '7-B', roll_number: String(i + 1), student_name: `S${i + 1}`, answers: JSON.stringify(build(i))
}));
const upload7 = { school_id: 'SCH001', school_name: 'Green Valley', district: 'North' };

test('very low scores: guessing gets no invented strengths or misunderstandings, and is called a baseline', () => {
    const { buildReport } = require('../report-stats');
    const key = lowKey();
    // Every option chosen equally often (B, C, D, A in turn): exactly what guessing looks like, 25% right
    const r = buildReport({ upload: upload7, key, reportDate: '1 Jan 2027', students: lowStudents(i => Object.fromEntries(key.questions.map((q, j) => [q.code, 'BCDA'[(i + j) % 4]]))) });
    assert.equal(r.overall.mean, 25);
    assert.equal(r.strengths_clear, false, 'no question is clearly above guessing');
    assert.equal(r.questions.filter(q => q.misunderstood).length, 0);
    assert.equal(r.questions.filter(q => q.tag === 'strength').length, 0);
    const text = r.findings.join(' ');
    assert.match(text, /picking at random gives about 25%\. The school average is close to that level/);
    assert.match(text, /baseline/);
    assert.match(text, /No question was answered correctly by clearly more students than guessing/);
    assert.doesNotMatch(text, /strongest subject/);
    assert.doesNotMatch(text, /misunderstanding/);
});

test('very low scores: a real shared mistake and real strengths still show, and blanks are explained', () => {
    const { buildReport } = require('../report-stats');
    const key = lowKey();
    // M1 known by 70%; in M2 60% choose C; everything else spread evenly; S3 and S4 mostly blank (unfinished)
    const answers = (i) => {
        const a = Object.fromEntries(key.questions.map((q, j) => [q.code, 'BCDA'[(i + j) % 4]]));
        a.M1 = i < 28 ? 'A' : 'B';
        a.M2 = i < 24 ? 'C' : 'BDA'[i % 3];
        if (i >= 8) { delete a.S3; delete a.S4; delete a.E3; delete a.E4; delete a.M3; delete a.M4; }
        return a;
    };
    const r = buildReport({ upload: upload7, key, reportDate: '1 Jan 2027', students: lowStudents(answers) });
    assert.ok(r.overall.mean <= 30, `mean ${r.overall.mean}`);
    const q = (code) => r.questions.find(x => x.code === code);
    assert.equal(q('M1').above_chance, true);
    assert.equal(q('M1').tag, 'strength');
    assert.equal(r.strengths_clear, true);
    assert.equal(q('M2').misunderstood, true, '60% chose C with 40 students: clearly not luck');
    const text = r.findings.join(' ');
    assert.match(text, /of the answers were left blank, mostly in the last questions of each section\. Of the questions students did answer, \d+% were right/);
    assert.match(text, /In 1 question more students chose one particular wrong answer/);
});

test('very low scores from unfinished papers are not called guessing', () => {
    const { buildReport } = require('../report-stats');
    // Only the first question of each section answered, and answered right: 25% overall, 100% of answers right
    const r = buildReport({ upload: upload7, key: lowKey(), reportDate: '1 Jan 2027', students: lowStudents(() => ({ M1: 'A', S1: 'A', E1: 'A' })) });
    assert.equal(r.overall.mean, 25);
    assert.equal(r.answers.right_of_answered, 100);
    const text = r.findings.join(' ');
    assert.doesNotMatch(text, /picking at random/);
    assert.match(text, /75% of the answers were left blank, mostly in the last questions of each section\. Of the questions students did answer, 100% were right: the average is low mainly because questions were left unanswered/);
});

test('data checks catch shifted columns, a suspicious key, guessing, blanks, copies and one-letter sheets', () => {
    const { dataChecks } = require('../data-checks');
    const key = lowKey();
    const codes = (checks) => checks.map(c => c.code);
    const right = Object.fromEntries(key.questions.map(q => [q.code, 'A']));
    // About 70% right, each sheet different (a simple repeatable hash of student and question)
    const hash = (i, j) => (((i + 1) * 2654435761) ^ ((j + 1) * 40503)) >>> 0;
    const varied = (i) => Object.fromEntries(key.questions.map((q, j) => [q.code, hash(i, j) % 100 < 70 ? 'A' : 'BCD'[hash(i, j) % 3]]));

    // A good school (about 70% right, varied sheets): nothing to report
    assert.deepEqual(dataChecks({ questions: key.questions, students: lowStudents(varied) }), []);

    // Answers typed one column to the right in every subject (a key with varied letters, students mostly right)
    const lettered = key.questions.map((q, j) => ({ ...q, correct: ['ABCD'[j % 4]] }));
    const shifted = dataChecks({
        questions: lettered,
        students: lowStudents(i => {
            const real = Object.fromEntries(lettered.map((q, j) => [q.code, hash(i, j) % 100 < 80 ? q.correct[0] : 'ABCD'[(j + 1) % 4]]));
            const out = {};
            for (const p of ['M', 'S', 'E']) for (let n = 2; n <= 4; n++) out[`${p}${n}`] = real[`${p}${n - 1}`];
            return out;
        })
    });
    assert.ok(codes(shifted).includes('shifted'), JSON.stringify(codes(shifted)));

    // Key says A but 90% chose B in every question: the key looks wrong, and 10% right is far below guessing
    const keyWrong = dataChecks({ questions: key.questions, students: lowStudents(i => Object.fromEntries(key.questions.map(q => [q.code, i % 10 ? 'B' : 'A']))) });
    const mw = keyWrong.find(c => c.code === 'majority_wrong');
    assert.equal(mw.level, 'warning');
    assert.equal(mw.items.length, 12);
    assert.match(mw.items[0], /M1: 90% chose B, key says A/);
    assert.ok(codes(keyWrong).includes('below_chance'));

    // Options chosen evenly: guessing
    assert.ok(codes(dataChecks({ questions: key.questions, students: lowStudents(i => Object.fromEntries(key.questions.map((q, j) => [q.code, 'ABCD'[(i + j) % 4]]))) })).includes('guessing'));

    // Only the first question of each section answered: blanks at the end, answered ones mostly right
    const blanks = dataChecks({ questions: key.questions, students: lowStudents(() => ({ M1: 'A', S1: 'A', E1: 'A' })) }).find(c => c.code === 'blanks');
    assert.equal(blanks.level, 'warning');
    assert.match(blanks.detail, /last questions of each section.*100% were right/);

    // Students with every answer right have identical sheets: that is not copying
    assert.deepEqual(dataChecks({ questions: key.questions, students: lowStudents(() => right) }), []);

    // Two identical sheets with the same wrong answers, and one all-B sheet
    const sheets = lowStudents(varied);
    sheets[4].answers = sheets[5].answers = JSON.stringify({ ...right, M1: 'B', M2: 'C', S1: 'D', E4: 'B' });
    sheets[9].answers = JSON.stringify(Object.fromEntries(key.questions.map(q => [q.code, 'B'])));
    const copies = dataChecks({ questions: key.questions, students: sheets });
    assert.deepEqual(copies.find(c => c.code === 'duplicates').items, ['Roll 5 (7-A), 6 (7-A)']);
    assert.deepEqual(copies.find(c => c.code === 'one_letter').items, ['Roll 10 (7-A)']);

    // Absent students are not counted as blanks, copies or one-letter sheets
    assert.deepEqual(dataChecks({ questions: key.questions, students: [...lowStudents(varied), { roll_number: '99', answers: '{}' }, { roll_number: '98', answers: '{}' }] }), []);
});

test('admins see the data checks after uploading and when reviewing, and must confirm them to approve', { timeout: 120000 }, async () => {
    const key = (await uploadKey(tokens.admin, excel(keyRows), { name: 'Checks test' })).json.answer_key;
    // Every student marks the same wrong option for M1 and S1
    const rows = Array.from({ length: 12 }, (_, i) => ({ 'ROLL NO': 300 + i, NAME: `Kid ${i}`, CLASS: '7', M1: 'D', M2: i % 2 ? 'C' : 'A', S1: 'C' }));
    const up = await uploadFile(tokens.admin, excel(rows), { keyId: key.key_id });
    assert.equal(up.status, 200, up.text);
    assert.ok(Array.isArray(up.json.data_checks));
    assert.ok(up.json.data_checks.some(c => c.code === 'majority_wrong'), JSON.stringify(up.json.data_checks));

    const detail = await call('GET', `/api/upload/${up.json.upload_id}`, { token: tokens.admin });
    assert.ok(detail.json.data_checks.some(c => c.code === 'majority_wrong'));

    // Approving needs a confirmation while there are warnings, and the confirmation is recorded
    const id = up.json.upload_id;
    const blocked = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED' } });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.code, 'DATA_WARNINGS');
    assert.ok(blocked.json.details.some(d => /answer key/.test(d)));
    assert.equal((await call('GET', `/api/upload/${id}`, { token: tokens.admin })).json.upload.status, 'PENDING');
    const ok = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED', accept_data_warnings: true } });
    assert.equal(ok.status, 200, ok.text);
    const after = (await call('GET', `/api/upload/${id}`, { token: tokens.admin })).json.upload;
    assert.match(after.review_notes || after.notes || '', /Approved despite data warnings/);
});

test('grades 6, 7 and 8 in one file: each student is marked with their own grade\'s key; the report has a section per grade', { timeout: 60000 }, async () => {
    const keyRows = [
        ...[['6', 'A', 'B', 'C', 'D', 'Fractions', 'Fractions', 'Verbs', 'Idioms'],
            ['7', 'B', 'C', 'A', 'B', 'Decimals', 'Angles', 'Punctuation', 'Synonyms'],
            ['VIII', 'C', 'D', 'B', 'C', 'Ratio', 'Ratio', 'Tenses', 'Tenses']].flatMap(([grade, m1, m2, e1, e2, l1, l2, l3, l4]) => [
            { Grade: grade, 'Question ID': 'M1', Subject: 'Math', 'Learning outcome': l1, 'Correct answer': m1 },
            { Grade: grade, 'Question ID': 'M2', Subject: 'Math', 'Learning outcome': l2, 'Correct answer': m2 },
            { Grade: grade, 'Question ID': 'E1', Subject: 'English', 'Learning outcome': l3, 'Correct answer': e1 },
            { Grade: grade, 'Question ID': 'E2', Subject: 'English', 'Learning outcome': l4, 'Correct answer': e2 }
        ])
    ];
    const created = await uploadKey(tokens.admin, excel(keyRows), { name: 'Sodhana grades 6-8', className: '' });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.equal(created.json.answer_key.question_count, 12);
    const keyId = created.json.answer_key.key_id;

    const row = (cls, roll, m1, m2, e1, e2) => ({ 'Roll No': roll, Class: cls, M1: m1, M2: m2, E1: e1, E2: e2 });
    // A grade the key does not have, or no class at all, is refused: the student could not be marked
    const bad = await uploadFile(tokens.admin, excel([row('9', 1, 'A', 'A', 'A', 'A'), row('', 2, 'A', 'A', 'A', 'A')]), { keyId });
    assert.equal(bad.status, 400);
    assert.match(bad.json.details.join('\n'), /Row 2: student 1 is in grade 9, but this answer key only has grades 6, 7 and 8/);
    assert.match(bad.json.details.join('\n'), /Row 3: student 2 has no class or grade/);

    const up = await uploadFile(tokens.admin, excel([
        row('6A', 1, 'A', 'B', 'C', 'D'),   // grade 6: all right, 100
        row('6A', 2, 'C', 'C', 'C', 'A'),   // grade 6: Math 0, English 50
        row('7', 1, 'B', 'C', 'A', 'B'),    // grade 7: all right with the grade 7 key
        row('7', 2, 'A', 'B', 'C', 'D'),    // grade 6's answers: all wrong in grade 7
        row('VIII-B', 1, 'C', 'D', 'B', 'C') // grade 8 (Roman numerals): all right
    ]), { keyId });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.ok(Array.isArray(up.json.data_checks));

    const r = (await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.admin })).json.report;
    assert.deepEqual(r.sections.map(x => x.grade), ['6', '7', '8']);
    assert.equal(r.overall.mean, 65, '(100 + 25 + 100 + 0 + 100) / 5');
    assert.deepEqual(r.sections.map(x => x.overall.mean), [62.5, 50, 100]);
    assert.ok(r.findings.some(f => f.startsWith('Grade averages: grade 6 63%, grade 7 50% and grade 8 100%')), r.findings.join('\n'));

    // Students needing attention, with the learning outcomes each should work on
    const g7 = r.sections[1];
    const math7 = g7.attention.subjects.find(x => x.name === 'Math');
    assert.deepEqual(math7.students.map(x => [x.roll, x.band, x.focus]), [['2', 'd', ['Decimals', 'Angles']]]);
    assert.deepEqual(g7.attention.overall.map(x => [x.roll, x.subjects]), [['2', ['Math', 'English']]]);
    const g6 = r.sections[0];
    assert.deepEqual(g6.attention.subjects.find(x => x.name === 'Math').students.map(x => [x.roll, x.focus]), [['2', ['Fractions']]]);
    assert.equal(g6.attention.subjects.find(x => x.name === 'English').students.length, 0, 'English 50% is a B');
    // Learning outcomes: the two Fractions questions count as one outcome
    assert.deepEqual(g6.subjects.find(x => x.name === 'Math').outcomes.map(o => [o.name, o.questions]), [['Fractions', ['M1', 'M2']]]);
    assert.deepEqual(g7.subjects.find(x => x.name === 'Math').aod.map(o => o.name).length, 1);

    // The answer sheet template has a sheet per grade, each with that grade's questions
    const sheet = await download(tokens.admin, `/api/answer-keys/${keyId}/template`);
    assert.equal(sheet.status, 200);
    const sheetBook = xlsx.read(sheet.buffer);
    assert.deepEqual(sheetBook.SheetNames, ['Grade 6', 'Grade 7', 'Grade 8', 'How to fill']);
    const header = xlsx.utils.sheet_to_json(sheetBook.Sheets['Grade 7'], { header: 1 });
    assert.deepEqual(header[0], ['ROLL NO', 'NAME', 'CLASS', 'M1', 'M2', 'E1', 'E2']);
    assert.ok(!(header[1] || []).some(v => String(v ?? '').trim()), 'students start on row 2');

    // The report card, its guide and the detailed report for teachers render
    const id = up.json.upload_id;
    await generatePDF(id, path.join(os.tmpdir(), `grades-card-${id}.pdf`), require('../auth').issueRenderToken(id), { snapshot: true });
    await generatePDF(id, path.join(os.tmpdir(), `grades-guide-${id}.pdf`), require('../auth').issueRenderToken(id), { guide: true });
    await generatePDF(id, path.join(os.tmpdir(), `grades-${id}.pdf`), require('../auth').issueRenderToken(id));

    // Approved, the principal gets a one-page school summary, a report card per grade and the guide
    const ap = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: id, status: 'APPROVED', accept_data_warnings: true } });
    assert.equal(ap.status, 200, ap.text);
    assert.equal(ap.json.email_status, 'SENT');
    const mail = await waitForMail(m => m.data.includes(`School_summary_Green_Valley_High_School_${id}.pdf`));
    const body = decodeQP(mail.data);
    assert.match(body, /Subject: Your school report cards: Sodhana grades 6-8 - Green Valley High\s+School/);
    for (const g of ['6', '7', '8']) assert.match(mail.data, new RegExp(`Grade_${g}_report_card_Green_Valley_High_School_${id}\\.pdf`));
    assert.match(mail.data, /How_to_read_your_report_card\.pdf/);
    assert.equal((mail.data.match(/Content-Type: application\/pdf/g) || []).length, 5);
    assert.match(body, /Five documents are attached/);
    assert.match(body, /share each grade report card with that grade's teachers/);
    assert.match(body.replace(/\s+/g, ' '), /download a pack with that subject's page for every grade/);

    // The school can list and download every PDF: summary, grade cards, guide, subject packs, all grades
    const list = await call('GET', `/api/upload/${id}/report-files`, { token: tokens.s1 });
    assert.equal(list.status, 200);
    assert.equal(list.json.several, true);
    assert.deepEqual(list.json.files.map(f => [f.file, f.name]), [
        [`summary_${id}.pdf`, 'School summary'],
        [`grade_${id}_0.pdf`, 'Grade 6 report card'],
        [`grade_${id}_1.pdf`, 'Grade 7 report card'],
        [`grade_${id}_2.pdf`, 'Grade 8 report card'],
        [`guide_${id}.pdf`, 'How to read the report card'],
        [`subject_${id}_0.pdf`, 'Math: every grade'],
        [`subject_${id}_1.pdf`, 'English: every grade'],
        [`snapshot_${id}.pdf`, 'All grades in one PDF'],
        [`report_${id}.pdf`, 'Detailed report for teachers']
    ]);
    for (const f of list.json.files) {
        const got = await download(tokens.s1, `/generated-reports/${f.file}`);
        assert.equal(got.status, 200, f.file);
        assert.equal(got.buffer.subarray(0, 5).toString(), '%PDF-', f.file);
    }
    assert.match(list.json.files.find(f => f.file === `subject_${id}_0.pdf`).download_name, /^Math_teacher_pack_\d+\.pdf$/);
    assert.equal((await download(tokens.s1, `/generated-reports/grade_${id}_3.pdf`)).status, 404);
    assert.equal((await download(tokens.s1, `/generated-reports/subject_${id}_2.pdf`)).status, 404);
    assert.equal((await download(tokens.s2, `/generated-reports/grade_${id}_0.pdf`)).status, 404);

    // Deleting the upload removes every one of its PDFs
    assert.equal((await call('DELETE', `/api/upload/${id}`, { token: tokens.admin })).status, 200);
    const left = fs.readdirSync(process.env.REPORTS_DIR).filter(n => new RegExp(`_${id}(_\\d+)?\\.pdf$`).test(n));
    assert.deepEqual(left, []);
});

test('the report card compares with the school\'s previous approved test', { timeout: 120000 }, async () => {
    const school = await call('POST', '/api/schools', { token: tokens.admin, body: { school_id: 'SCH777', school_name: 'Hill Top School', contact_name: 'Principal', principal_email: 'principal.sch777@example.org', district: 'East' } });
    assert.ok([200, 201].includes(school.status), school.text);
    const makeKey = async (name) => {
        const rows = ['M1', 'M2', 'S1', 'S2'].map((code, i) => ({ 'Question ID': code, Subject: code[0] === 'M' ? 'Math' : 'Science', 'Learning outcome': `Outcome ${code}`, 'Correct answer': 'ABCD'[i], Marks: 1 }));
        return (await uploadKey(tokens.admin, excel(rows), { name })).json.answer_key.key_id;
    };
    const sheet = (rows, { names = true } = {}) => excel(rows.map(([roll, m1, m2, s1, s2]) => ({ 'ROLL NO': roll, NAME: names ? `Student ${roll}` : '', CLASS: '7-A', M1: m1, M2: m2, S1: s1, S2: s2 })));
    const report = async (id) => (await call('GET', `/api/report-data/${id}`, { token: tokens.admin })).json.report;

    // Sodhana 1: half right in each subject (50%). Sodhana 2: Math all right, Science half (75%)
    const first = await uploadFile(tokens.admin, sheet([[1, 'A', 'A', 'C', 'A'], [2, 'A', 'A', 'C', 'A']]), { schoolId: 'SCH777', keyId: await makeKey('Sodhana 1') });
    assert.equal(first.status, 200, first.text);
    const second = await uploadFile(tokens.admin, sheet([[1, 'A', 'B', 'C', 'A'], [2, 'A', 'B', 'A', 'D']], { names: false }), { schoolId: 'SCH777', keyId: await makeKey('Sodhana 2') });
    assert.equal(second.status, 200, second.text);
    // Students without names: the admin is told the report card will show IDs only
    assert.match(second.json.warnings.join(' '), /The student name column is empty, so the report card will list students by roll number or ID only/);

    // Only an approved earlier test counts
    assert.equal((await report(second.json.upload_id)).previous, null);
    const approved = await call('POST', '/api/approve-upload', { token: tokens.admin, body: { upload_id: first.json.upload_id, status: 'APPROVED', accept_data_warnings: true } });
    assert.equal(approved.status, 200, approved.text);

    const now = await report(second.json.upload_id);
    assert.equal(now.overall.mean, 75);
    assert.equal(now.previous.test, 'Sodhana 1');
    assert.equal(now.previous.mean, 50);
    assert.deepEqual(now.previous.subjects, { Math: { mean: 50, nsf: null }, Science: { mean: 50, nsf: null } });
    assert.equal(now.previous.grades, null);
    assert.match(now.previous.date, /\d{2} \w{3} \d{4}/);
    // The first test has nothing before it
    assert.equal((await report(first.json.upload_id)).previous, null);

    // The report card with "Since the last test" renders
    const id = second.json.upload_id;
    await generatePDF(id, path.join(os.tmpdir(), `trend-card-${id}.pdf`), require('../auth').issueRenderToken(id), { snapshot: true });
});

test('one sheet per grade: "Grade 6", "Grade 7" and "Grade 8" sheets in the answer key and in the answer sheet', { timeout: 60000 }, async () => {
    // Each grade's own paper on its own sheet, with no Grade column; grade 8 has a question more
    const book = (sheets) => {
        const wb = xlsx.utils.book_new();
        for (const [name, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(wb, Array.isArray(rows[0]) ? xlsx.utils.aoa_to_sheet(rows) : xlsx.utils.json_to_sheet(rows), name);
        return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    };
    const q = (code, subject, outcome, correct) => ({ 'Question ID': code, Subject: subject, 'Learning outcome': outcome, 'Correct answer': correct });
    const keySheets = {
        'Grade 6': [q('M1', 'Math', 'Fractions', 'A'), q('E1', 'English', 'Verbs', 'B')],
        'Grade 7': [q('M1', 'Math', 'Decimals', 'C'), q('E1', 'English', 'Idioms', 'D')],
        'Grade 8': [q('M1', 'Math', 'Ratio', 'B'), q('M2', 'Math', 'Ratio', 'B'), q('E1', 'English', 'Tenses', 'A')],
        'How to fill': [['Instructions are not read']]
    };

    // Two sheets for one grade, and a Grade column that disagrees with its sheet, are refused
    const twice = await uploadKey(tokens.admin, book({ 'Grade 7': keySheets['Grade 7'], 'Class VII': keySheets['Grade 7'] }), { name: 'Twice', className: '' });
    assert.equal(twice.status, 400);
    assert.match(twice.json.details[0], /"Grade 7" and "Class VII" are both for grade 7/);
    const clash = await uploadKey(tokens.admin, book({ 'Grade 6': [{ Grade: 7, ...keySheets['Grade 6'][0] }], 'Grade 7': keySheets['Grade 7'] }), { name: 'Clash', className: '' });
    assert.equal(clash.status, 400);
    assert.match(clash.json.details.join('\n'), /Row 2 \(Grade 6 sheet\): says grade 7, but it is on the Grade 6 sheet/);

    const created = await uploadKey(tokens.admin, book(keySheets), { name: 'Sheets per grade', className: '' });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.equal(created.json.answer_key.question_count, 7);
    const keyId = created.json.answer_key.key_id;

    // The downloaded answer sheet has the same sheets; grade 8 has its extra column
    const template = xlsx.read((await download(tokens.admin, `/api/answer-keys/${keyId}/template`)).buffer);
    assert.deepEqual(template.SheetNames, ['Grade 6', 'Grade 7', 'Grade 8', 'How to fill']);
    assert.deepEqual(xlsx.utils.sheet_to_json(template.Sheets['Grade 8'], { header: 1 })[0], ['ROLL NO', 'NAME', 'CLASS', 'M1', 'M2', 'E1']);

    const head = ['ROLL NO', 'NAME', 'CLASS', 'M1', 'E1'];
    const skillRow = ['Skill', 'What each question tests. Leave this row as it is.', '', 'Math: x', 'English: y'];
    // A student on the wrong grade's sheet, and a sheet missing a column of its grade, are refused
    const wrongSheet = await uploadFile(tokens.admin, book({
        'Grade 6': [head, skillRow, [1, 'Asha', '7-A', 'A', 'B']],
        'Grade 8': [head, skillRow, [1, 'Ravi', '', 'B', 'A']]
    }), { keyId });
    assert.equal(wrongSheet.status, 400);
    assert.match(wrongSheet.json.details[0], /The Grade 8 sheet has no column for M2/);
    const wrongClass = await uploadFile(tokens.admin, book({ 'Grade 6': [head, skillRow, [1, 'Asha', '7-A', 'A', 'B']] }), { keyId });
    assert.equal(wrongClass.status, 400);
    assert.match(wrongClass.json.details.join('\n'), /Row 3: student 1 has class 7-A, which is grade 7\. Move them to the Grade 7 sheet/);

    // The same roll number on two grade sheets is two different students; CLASS can be left empty
    const up = await uploadFile(tokens.admin, book({
        'Grade 6': [head, skillRow, [1, 'Asha', '6-A', 'A', 'B'], [2, 'Bala', '', 'B', 'B']],
        'Grade 7': [head, skillRow, [1, 'Chitra', '', 'C', 'D']],
        'Grade 8': [[...head.slice(0, 4), 'M2', 'E1'], ['Skill', '', '', 'Math: Ratio', 'Math: Ratio', 'English: Tenses'], [1, 'Dev', 'VIII', 'B', 'C', 'A']],
        'How to fill': [['Instructions are not read']]
    }), { keyId });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    const r = (await call('GET', `/api/report-data/${up.json.upload_id}`, { token: tokens.admin })).json.report;
    assert.deepEqual(r.sections.map(x => x.grade), ['6', '7', '8']);
    assert.deepEqual(r.sections.map(x => x.overall.mean), [75, 100, 66.7]);
    // An empty CLASS becomes the grade of the sheet; a written section is kept
    const students = (await call('GET', `/api/upload/${up.json.upload_id}`, { token: tokens.admin })).json.students;
    assert.deepEqual(students.map(s => s.class).sort(), ['6', '6-A', '7', 'VIII']);
});

test('FDR / OMR answer sheets: subject titles on row 1, Student Id and PaperCode, more than one option marked', async () => {
    const key = (await uploadKey(tokens.admin, excel([
        { 'Question ID': '1', Subject: 'English', 'Correct answer': 'A' },
        { 'Question ID': '2', Subject: 'English', 'Correct answer': 'B' },
        { 'Question ID': '3', Subject: 'Mathematics', 'Correct answer': 'C' },
        { 'Question ID': '4', Subject: 'Mathematics', 'Correct answer': 'D' }
    ]), { name: 'Sodhana style' })).json.answer_key;
    // As exported by the OMR scanner: subject names above the question numbers
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([
        ['', '', 'English', '', 'Mathematics', ''],
        ['Student Id', 'PaperCode', 1, 2, 3, 4],
        [5695420001, 2, 'A', 'B', 'C', 'D'],
        [5695420002, 2, 'A', 'BD', 'C', 'A'],
        [5695420003, 2, '', 'B', 'A,C', 'D']
    ]), 'Grade 7');
    const up = await uploadFile(tokens.admin, xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }), { keyId: key.key_id });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.total_students, 3);
    assert.ok(up.json.warnings.some(w => /2 answers have more than one option marked \(rows 4, 5\)\. They are counted as wrong/.test(w)), up.json.warnings.join('\n'));

    const detail = await call('GET', `/api/upload/${up.json.upload_id}`, { token: tokens.admin });
    const byRoll = Object.fromEntries(detail.json.students.map(s => [s.roll_number, s]));
    assert.deepEqual(Object.keys(byRoll).sort(), ['5695420001', '5695420002', '5695420003']);
    const data = (roll) => typeof byRoll[roll].response_data === 'string' ? JSON.parse(byRoll[roll].response_data) : byRoll[roll].response_data;
    assert.equal(data('5695420001')['% Score'], 100);
    assert.equal(data('5695420002')['English %'], 50, 'BD is wrong');
    assert.equal(data('5695420003')['Mathematics %'], 50, 'A,C is wrong');
    assert.equal(data('5695420001').PaperCode, undefined, 'the paper code is not a score');
});

test('server errors do not leak internals', async () => {
    const r = await call('POST', '/api/approve-upload', { token: tokens.admin, body: '{not json' });
    assert.equal(r.status, 400);
    assert.ok(!/at |\\|\//.test(r.json.error));
});

test('file names say the school and test: "Assessment name_School code_Academic year.xlsx"', async () => {
    const { parseUploadName } = require('../upload-name');
    assert.deepEqual(parseUploadName('Sodhana 1_569542_2026-27.xlsx'), { assessment: 'Sodhana 1', school_code: '569542', academic_year: '2026-27' });
    assert.deepEqual(parseUploadName('Unit_test_2_SCH001_2026-2027 (1).xls'), { assessment: 'Unit_test_2', school_code: 'SCH001', academic_year: '2026-27' });
    assert.match(parseUploadName('answers.xlsx').error, /Assessment name_School code_Academic year/);
    assert.match(parseUploadName('Sodhana 1_SCH001_2026-28.xlsx').error, /not an academic year/);

    const key = (await uploadKey(tokens.admin, excel(keyRows), { name: 'Name Rule Test' })).json.answer_key;
    const school = await call('POST', '/api/schools', { token: tokens.admin, body: {
        school_id: 'SCH021', school_name: 'Hill Top School', principal_email: 'hm.hilltop@example.org', udise_code: '36120000021'
    } });
    assert.equal(school.status, 201, school.text);
    const detect = (name, token = tokens.admin) => call('GET', `/api/upload/detect?file_name=${encodeURIComponent(name)}`, { token });

    // Case, spaces and punctuation in the test name do not matter; the code may be the UDISE code
    const found = (await detect('name-rule test_36120000021_2026-27.xlsx')).json;
    assert.deepEqual(found.errors, []);
    assert.equal(found.school.school_id, 'SCH021');
    assert.equal(found.test.key_id, key.key_id);
    assert.equal(found.academic_year, '2026-27');
    assert.deepEqual(found.earlier, []);
    const unknown = (await detect('Nothing like it_SCH999_2026-27.xlsx')).json;
    assert.equal(unknown.errors.length, 2);
    assert.match(unknown.errors.join(' '), /No school has the code "SCH999"/);
    assert.match(unknown.errors.join(' '), /No test is called "Nothing like it"/);
    assert.equal((await detect('x_SCH001_2026-27.xlsx', tokens.s1)).status, 403);

    // Upload with nothing but the file: school, test and year come from its name
    const t = await download(tokens.admin, `/api/answer-keys/${key.key_id}/template`);
    const wb = xlsx.read(t.buffer);
    xlsx.utils.sheet_add_aoa(wb.Sheets['Student Data'], [[1, 'Anitha K', '7-A', 'B', 'C', 'D']], { origin: 'A2' });
    const filled = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const up = await uploadFile(tokens.admin, filled, { name: 'Name Rule Test_SCH021_2026-27.xlsx', schoolId: null });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.school_id, 'SCH021');
    assert.equal(up.json.key_name, 'Name Rule Test');
    assert.equal(up.json.academic_year, '2026-27');
    const stored = (await call('GET', `/api/upload/${up.json.upload_id}`, { token: tokens.admin })).json.upload;
    assert.equal(stored.key_id, key.key_id);
    assert.equal(stored.academic_year, '2026-27');
    // A second file for the same school and test is flagged before it is uploaded
    assert.deepEqual((await detect('Name Rule Test_SCH021_2026-27.xlsx')).json.earlier.map(u => u.upload_id), [up.json.upload_id]);

    // A name that does not say the school and test is refused, with the reasons
    const bad = await uploadFile(tokens.admin, filled, { name: 'answers.xlsx', schoolId: null });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /Could not tell the school and test from the file name "answers\.xlsx"/);
    assert.match(bad.json.details.join(' '), /Assessment name_School code_Academic year/);
});
