const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const path = require('path');
require('dotenv').config();

let dbInstance = null;
let initPromise = null;

// ============================================
// Write serialisation
// ============================================
// The app uses one SQLite connection. A transaction on it would silently pick up
// statements from other requests running at the same time, so every write and every
// transaction goes through this queue, one after another. Reads are not queued.
let writeQueue = Promise.resolve();

function withWriteLock(fn) {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.catch(() => {});
    return run;
}

// ============================================
// Setup
// ============================================

// Adds columns introduced after the first release, so existing databases keep working.
async function migrate(conn) {
    const columns = (await conn.all('PRAGMA table_info(uploads)')).map(c => c.name);
    const add = async (name, type) => {
        if (!columns.includes(name)) await conn.exec(`ALTER TABLE uploads ADD COLUMN ${name} ${type}`);
    };
    // NOT_SENT | SENT | FAILED | SKIPPED (email not set up)
    await add('email_status', "TEXT DEFAULT 'NOT_SENT'");
    await add('email_error', 'TEXT');
    await add('email_attempted_at', 'DATETIME');
    // Answer key the upload was marked with (NULL for files that already hold scores)
    await add('key_id', 'INTEGER REFERENCES answer_keys(key_id)');
    // Academic year from the file name, e.g. "2026-27" (NULL for older uploads)
    await add('academic_year', 'TEXT');
    // When the report reached the principal (the email was sent)
    if (!columns.includes('delivered_at')) {
        await add('delivered_at', 'DATETIME');
        await conn.exec("UPDATE uploads SET delivered_at = email_attempted_at WHERE status = 'COMPLETED' AND delivered_at IS NULL");
    }

    const studentColumns = (await conn.all('PRAGMA table_info(students)')).map(c => c.name);
    // The options each student chose, by question code (JSON), for answer-key uploads
    if (!studentColumns.includes('answers')) await conn.exec('ALTER TABLE students ADD COLUMN answers TEXT');

    // School contact details: the person to call and the school's UDISE code (11 digits).
    // The existing "phone" column holds the contact number.
    const schoolColumns = (await conn.all('PRAGMA table_info(schools)')).map(c => c.name);
    if (!schoolColumns.includes('contact_name')) await conn.exec('ALTER TABLE schools ADD COLUMN contact_name TEXT');
    if (!schoolColumns.includes('udise_code')) await conn.exec('ALTER TABLE schools ADD COLUMN udise_code TEXT');
    await conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_schools_udise ON schools(udise_code) WHERE udise_code IS NOT NULL');
}

async function initDatabase() {
    try {
        const dbPath = process.env.DB_PATH
            ? path.resolve(process.env.DB_PATH)
            : path.resolve(__dirname, 'database.sqlite');
        const conn = await open({ filename: dbPath, driver: sqlite3.Database });

        // SQLite ignores FOREIGN KEY / ON DELETE CASCADE unless this is switched on per connection
        await conn.exec('PRAGMA foreign_keys = ON;');
        // Wait instead of failing if the file is briefly locked (e.g. by the create-user script)
        await conn.exec('PRAGMA busy_timeout = 5000;');

        await conn.exec(`
            CREATE TABLE IF NOT EXISTS schools (
                school_id TEXT PRIMARY KEY,
                school_name TEXT NOT NULL,
                principal_email TEXT NOT NULL,
                district TEXT,
                address TEXT,
                phone TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS uploads (
                upload_id INTEGER PRIMARY KEY AUTOINCREMENT,
                school_id TEXT NOT NULL,
                file_name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                status TEXT DEFAULT 'PENDING',
                uploaded_by TEXT,
                uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                reviewed_by TEXT,
                reviewed_at DATETIME,
                total_students INTEGER DEFAULT 0,
                notes TEXT,
                FOREIGN KEY (school_id) REFERENCES schools(school_id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS students (
                student_id INTEGER PRIMARY KEY AUTOINCREMENT,
                upload_id INTEGER NOT NULL,
                school_id TEXT NOT NULL,
                student_name TEXT,
                class TEXT,
                roll_number TEXT,
                response_data TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (upload_id) REFERENCES uploads(upload_id) ON DELETE CASCADE,
                FOREIGN KEY (school_id) REFERENCES schools(school_id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_students_upload ON students(upload_id);
            CREATE INDEX IF NOT EXISTS idx_uploads_school ON uploads(school_id);

            CREATE TABLE IF NOT EXISTS users (
                user_id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK (role IN ('admin', 'school')),
                school_id TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (school_id) REFERENCES schools(school_id) ON DELETE CASCADE,
                CHECK ((role = 'school' AND school_id IS NOT NULL) OR (role = 'admin' AND school_id IS NULL))
            );

            -- One per test: the questions with their correct answers, as JSON
            CREATE TABLE IF NOT EXISTS answer_keys (
                key_id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                class_name TEXT,
                file_name TEXT,
                questions TEXT NOT NULL,
                uploaded_by TEXT,
                uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await migrate(conn);

        // Seed sample data if schools table is empty.
        // Emails use example.org (reserved, never delivered) so test approvals cannot email real people.
        const schoolsCount = await conn.get('SELECT COUNT(*) as count FROM schools');
        if (schoolsCount.count === 0) {
            await conn.exec(`
                INSERT INTO schools (school_id, school_name, principal_email, district, address, phone) VALUES
                ('SCH001', 'Green Valley High School', 'principal.sch001@example.org', 'North District', '123 Education Lane', '+91-9876543210'),
                ('SCH002', 'Sunrise Academy', 'principal.sch002@example.org', 'South District', '456 Learning Street', '+91-9876543211'),
                ('SCH003', 'Bright Future School', 'principal.sch003@example.org', 'East District', '789 Knowledge Road', '+91-9876543212');
            `);
            console.log('🌱 Sample schools data seeded');
        }

        dbInstance = conn;
        console.log('✅ SQLite Database connected successfully');
        return true;
    } catch (error) {
        console.error('❌ Database initialization failed:', error.message);
        return false;
    }
}

// Opens the database once, however many requests ask at the same time
function ready() {
    if (dbInstance) return Promise.resolve(true);
    if (!initPromise) initPromise = initDatabase().finally(() => { initPromise = null; });
    return initPromise;
}

async function connection() {
    if (!(await ready())) throw new Error('Database is not available');
    return dbInstance;
}

// Runs fn(tx) inside one transaction; everything is rolled back if it throws.
// tx.run / tx.get / tx.all must be used inside fn (not db.query, which would wait on the lock).
async function transaction(fn) {
    const conn = await connection();
    return withWriteLock(async () => {
        await conn.exec('BEGIN IMMEDIATE');
        try {
            const result = await fn({
                run: (sql, params = []) => conn.run(sql, params),
                get: (sql, params = []) => conn.get(sql, params),
                all: (sql, params = []) => conn.all(sql, params),
                prepare: (sql) => conn.prepare(sql)
            });
            await conn.exec('COMMIT');
            return result;
        } catch (error) {
            await conn.exec('ROLLBACK').catch(() => {});
            throw error;
        }
    });
}

// ============================================
// Queries
// ============================================

const db = {
    async query(sql, params = []) {
        const conn = await connection();
        try {
            const verb = sql.trim().slice(0, 6).toUpperCase();
            if (verb === 'SELECT' || verb.startsWith('PRAGMA')) {
                return await conn.all(sql, params);
            }
            const result = await withWriteLock(() => conn.run(sql, params));
            return {
                insertId: result.lastID,
                affectedRows: result.changes,
                lastID: result.lastID,
                changes: result.changes
            };
        } catch (error) {
            console.error('Database query error:', error.message);
            throw error;
        }
    },

    // ---------- Schools ----------

    async getSchool(schoolId) {
        const rows = await this.query('SELECT * FROM schools WHERE school_id = ?', [schoolId]);
        return rows[0];
    },

    async getSchools(schoolId = null) {
        if (schoolId) {
            return await this.query('SELECT school_id, school_name, district FROM schools WHERE school_id = ?', [schoolId]);
        }
        return await this.query('SELECT school_id, school_name, district FROM schools ORDER BY school_name');
    },

    // Everything about every school, for admins
    async getSchoolsFull() {
        return await this.query(`
            SELECT school_id, school_name, udise_code, contact_name, phone, principal_email, district, created_at, updated_at
            FROM schools ORDER BY school_name`);
    },

    async getSchoolByUdise(udiseCode) {
        const rows = await this.query('SELECT school_id, school_name FROM schools WHERE udise_code = ?', [udiseCode]);
        return rows[0];
    },

    async createSchool(s) {
        await this.query(
            `INSERT INTO schools (school_id, school_name, udise_code, contact_name, phone, principal_email, district)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [s.school_id, s.school_name, s.udise_code || null, s.contact_name || null, s.phone || null, s.principal_email, s.district || null]
        );
    },

    async updateSchool(schoolId, s) {
        const result = await this.query(
            `UPDATE schools SET school_name = ?, udise_code = ?, contact_name = ?, phone = ?, principal_email = ?, district = ?,
                updated_at = CURRENT_TIMESTAMP WHERE school_id = ?`,
            [s.school_name, s.udise_code || null, s.contact_name || null, s.phone || null, s.principal_email, s.district || null, schoolId]
        );
        return result.changes === 1;
    },

    // Adds or updates many schools from an Excel file in one transaction (all or nothing).
    // Rows are matched on school_id. In an update, an optional field left empty keeps its old value.
    async importSchools(rows) {
        const OPTIONAL = ['udise_code', 'contact_name', 'phone', 'district'];
        return transaction(async (tx) => {
            const existing = new Map((await tx.all('SELECT * FROM schools')).map(s => [s.school_id, s]));
            // Clear the UDISE codes about to change first, so two schools can swap codes in one file
            for (const row of rows) {
                const old = existing.get(row.school_id);
                if (old && row.udise_code && old.udise_code !== row.udise_code) {
                    await tx.run('UPDATE schools SET udise_code = NULL WHERE school_id = ?', [row.school_id]);
                }
            }
            let created = 0;
            let updated = 0;
            for (const row of rows) {
                const old = existing.get(row.school_id);
                const value = (name) => row[name] || (old && old[name]) || null;
                if (old) {
                    await tx.run(
                        `UPDATE schools SET school_name = ?, principal_email = ?, ${OPTIONAL.map(f => `${f} = ?`).join(', ')},
                            updated_at = CURRENT_TIMESTAMP WHERE school_id = ?`,
                        [row.school_name, row.principal_email, ...OPTIONAL.map(value), row.school_id]
                    );
                    updated++;
                } else {
                    await tx.run(
                        `INSERT INTO schools (school_id, school_name, principal_email, ${OPTIONAL.join(', ')})
                         VALUES (?, ?, ?, ${OPTIONAL.map(() => '?').join(', ')})`,
                        [row.school_id, row.school_name, row.principal_email, ...OPTIONAL.map(value)]
                    );
                    created++;
                }
            }
            return { created, updated };
        });
    },

    // ---------- Uploads ----------

    // Saves an upload and all its students in one transaction: either all of it is stored or none.
    async createUploadWithStudents(upload, students) {
        return transaction(async (tx) => {
            const result = await tx.run(
                `INSERT INTO uploads (school_id, file_name, file_path, uploaded_by, total_students, status, key_id, academic_year)
                 VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
                [upload.school_id, upload.file_name, upload.file_path, upload.uploaded_by, students.length, upload.key_id || null, upload.academic_year || null]
            );
            const uploadId = result.lastID;
            const stmt = await tx.prepare(
                `INSERT INTO students (upload_id, school_id, student_name, class, roll_number, response_data, answers)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
            );
            try {
                for (const s of students) {
                    await stmt.run([uploadId, upload.school_id, s.student_name, s.class, s.roll_number,
                        JSON.stringify(s.response_data), s.answers ? JSON.stringify(s.answers) : null]);
                }
            } finally {
                await stmt.finalize();
            }
            return uploadId;
        });
    },

    // All uploads, or only one school's when schoolId is given
    async getAllUploads(schoolId = null) {
        const where = schoolId ? 'WHERE u.school_id = ?' : '';
        return await this.query(`
            SELECT u.*, s.school_name, s.principal_email, k.name AS key_name
            FROM uploads u
            LEFT JOIN schools s ON u.school_id = s.school_id
            LEFT JOIN answer_keys k ON u.key_id = k.key_id
            ${where}
            ORDER BY u.uploaded_at DESC, u.upload_id DESC
        `, schoolId ? [schoolId] : []);
    },

    async getUpload(uploadId) {
        const rows = await this.query(`
            SELECT u.*, s.school_name, s.principal_email, s.district, k.name AS key_name
            FROM uploads u
            LEFT JOIN schools s ON u.school_id = s.school_id
            LEFT JOIN answer_keys k ON u.key_id = k.key_id
            WHERE u.upload_id = ?
        `, [uploadId]);
        return rows[0];
    },

    // Move an upload from one status to another. Only succeeds if it is currently in `fromStatus`,
    // so two requests can't both approve it and a REJECTED upload can't later be approved.
    // Returns true if the status changed.
    async transitionUploadStatus(uploadId, fromStatus, toStatus, reviewedBy, notes = undefined) {
        const setNotes = notes !== undefined ? ', notes = ?' : '';
        const params = [toStatus, reviewedBy, ...(notes !== undefined ? [notes] : []), uploadId, fromStatus];
        const result = await this.query(`
            UPDATE uploads
            SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP${setNotes}
            WHERE upload_id = ? AND status = ?
        `, params);
        return result.changes === 1;
    },

    // An approved upload becomes COMPLETED once its report has been emailed to the principal.
    // reviewed_by stays the admin who approved it.
    async markUploadDelivered(uploadId) {
        const result = await this.query(
            "UPDATE uploads SET status = 'COMPLETED', delivered_at = CURRENT_TIMESTAMP WHERE upload_id = ? AND status = 'APPROVED'",
            [uploadId]
        );
        return result.changes === 1;
    },

    // Records whether the principal's email was sent
    async setEmailStatus(uploadId, status, error = null) {
        return await this.query(
            'UPDATE uploads SET email_status = ?, email_error = ?, email_attempted_at = CURRENT_TIMESTAMP WHERE upload_id = ?',
            [status, error, uploadId]
        );
    },

    async getStudentsByUpload(uploadId) {
        return await this.query('SELECT * FROM students WHERE upload_id = ? ORDER BY student_id', [uploadId]);
    },

    // For the comparison on a report card: the latest approved upload of every other school
    // that took the same test, with its students
    async getPeerResults(keyId, excludeSchoolId) {
        const uploads = await this.query(`
            SELECT u.school_id, MAX(u.upload_id) AS upload_id
            FROM uploads u
            WHERE u.key_id = ? AND u.school_id != ? AND u.status IN ('APPROVED', 'COMPLETED')
            GROUP BY u.school_id
        `, [keyId, excludeSchoolId]);
        const peers = [];
        for (const u of uploads) {
            peers.push({ school_id: u.school_id, students: await this.getStudentsByUpload(u.upload_id) });
        }
        return peers;
    },

    // The school's latest approved test before this upload, with a different answer key: what the
    // report card compares with under "Since the last test"
    async getPreviousUpload(schoolId, uploadId, keyId) {
        const rows = await this.query(`
            SELECT u.*, k.name AS key_name
            FROM uploads u
            JOIN answer_keys k ON u.key_id = k.key_id
            WHERE u.school_id = ? AND u.upload_id < ? AND u.key_id != ? AND u.status IN ('APPROVED', 'COMPLETED')
            ORDER BY u.upload_id DESC
            LIMIT 1
        `, [schoolId, uploadId, keyId]);
        return rows[0] || null;
    },

    async getStudentsBySchool(schoolId) {
        return await this.query('SELECT * FROM students WHERE school_id = ? ORDER BY created_at DESC', [schoolId]);
    },

    // Students are deleted with it (ON DELETE CASCADE)
    async deleteUpload(uploadId) {
        return await this.query('DELETE FROM uploads WHERE upload_id = ?', [uploadId]);
    },

    // ---------- Answer keys ----------

    async createAnswerKey({ name, class_name, file_name, questions, uploaded_by }) {
        const result = await this.query(
            'INSERT INTO answer_keys (name, class_name, file_name, questions, uploaded_by) VALUES (?, ?, ?, ?, ?)',
            [name, class_name || null, file_name, JSON.stringify(questions), uploaded_by]
        );
        return result.insertId;
    },

    // Keys with their questions parsed, newest first, and how many uploads use each
    async listAnswerKeys() {
        const rows = await this.query(`
            SELECT k.*, (SELECT COUNT(*) FROM uploads u WHERE u.key_id = k.key_id) AS upload_count
            FROM answer_keys k
            ORDER BY k.uploaded_at DESC, k.key_id DESC
        `);
        return rows.map(parseKey);
    },

    async getAnswerKey(keyId) {
        const rows = await this.query(`
            SELECT k.*, (SELECT COUNT(*) FROM uploads u WHERE u.key_id = k.key_id) AS upload_count
            FROM answer_keys k WHERE k.key_id = ?
        `, [keyId]);
        return rows[0] ? parseKey(rows[0]) : undefined;
    },

    async deleteAnswerKey(keyId) {
        return await this.query('DELETE FROM answer_keys WHERE key_id = ?', [keyId]);
    },

    // ---------- Users ----------

    async getUserByUsername(username) {
        const rows = await this.query('SELECT * FROM users WHERE username = ?', [username]);
        return rows[0];
    },

    async countAdmins() {
        const rows = await this.query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
        return rows[0].count;
    },

    async createUser({ username, password_hash, role, school_id }) {
        const result = await this.query(
            'INSERT INTO users (username, password_hash, role, school_id) VALUES (?, ?, ?, ?)',
            [username, password_hash, role, role === 'school' ? school_id : null]
        );
        return result.insertId;
    },

    async listUsers() {
        return await this.query('SELECT user_id, username, role, school_id, created_at FROM users ORDER BY role, username');
    }
};

function parseKey(row) {
    let questions = [];
    try { questions = JSON.parse(row.questions); } catch { /* left empty */ }
    return { ...row, questions };
}

// Closes the connection (used by tests and scripts; the server keeps it open)
async function closeDatabase() {
    if (!dbInstance) return;
    const conn = dbInstance;
    dbInstance = null;
    await withWriteLock(() => conn.close());
}

module.exports = { db, testConnection: ready, transaction, closeDatabase };
