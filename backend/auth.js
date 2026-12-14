const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// ============================================
// Configuration
// ============================================

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    console.error('❌ JWT_SECRET is missing or shorter than 32 characters. Set it in backend/.env.');
    console.error('   Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
    process.exit(1);
}

const JWT_ALGORITHM = 'HS256';
const SESSION_TTL = process.env.SESSION_TTL || '8h';
const DOWNLOAD_LINK_TTL = process.env.DOWNLOAD_LINK_TTL || '7d';
const CALLBACK_TTL = process.env.CALLBACK_TTL || '2d';
const RENDER_TTL = '5m';

// Token types. Every token carries `typ` so one kind can never be used as another.
const TOKEN = {
    SESSION: 'session',   // logged-in user (admin or school)
    RENDER: 'render',     // headless Chrome reading one upload's report data
    DOWNLOAD: 'download', // link in the principal's email for one PDF
    CALLBACK: 'callback'  // n8n marking one upload COMPLETED
};

// ============================================
// Passwords (scrypt, built into Node)
// ============================================

const SCRYPT_KEYLEN = 64;
const MIN_PASSWORD_LENGTH = 12;

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// Used when the username does not exist, so a failed login takes the same time either way.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function verifyPassword(password, stored) {
    const [scheme, saltHex, hashHex] = String(stored || DUMMY_HASH).split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(expected, actual);
}

function validateNewPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
        return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
    }
    return null;
}

// ============================================
// Tokens
// ============================================

function sign(payload, expiresIn) {
    return jwt.sign(payload, JWT_SECRET, { algorithm: JWT_ALGORITHM, expiresIn });
}

function verify(token, expectedType) {
    try {
        const payload = jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
        return payload.typ === expectedType ? payload : null;
    } catch {
        return null;
    }
}

const issueSessionToken = (user) => sign({
    typ: TOKEN.SESSION,
    sub: String(user.user_id),
    username: user.username,
    role: user.role,
    school_id: user.school_id || null
}, SESSION_TTL);

const issueUploadToken = (type, uploadId, ttl) => sign({ typ: type, upload_id: Number(uploadId) }, ttl);
const issueRenderToken = (uploadId) => issueUploadToken(TOKEN.RENDER, uploadId, RENDER_TTL);
const issueDownloadToken = (uploadId) => issueUploadToken(TOKEN.DOWNLOAD, uploadId, DOWNLOAD_LINK_TTL);
const issueCallbackToken = (uploadId) => issueUploadToken(TOKEN.CALLBACK, uploadId, CALLBACK_TTL);

// True if `token` is a valid token of `type` scoped to exactly this upload.
function verifyUploadToken(token, type, uploadId) {
    const payload = token ? verify(token, type) : null;
    return !!payload && payload.upload_id === Number(uploadId);
}

function bearerToken(req) {
    const header = req.headers.authorization || '';
    return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

// ============================================
// Middleware
// ============================================

// Sets req.user if a valid session token is present; never rejects.
function attachUser(req, res, next) {
    const token = bearerToken(req);
    const payload = token ? verify(token, TOKEN.SESSION) : null;
    req.user = payload ? {
        user_id: Number(payload.sub),
        username: payload.username,
        role: payload.role,
        school_id: payload.school_id
    } : null;
    next();
}

function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    next();
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ error: 'Please log in' });
        if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have access to this' });
        next();
    };
}

// Admins see every school; a school user only their own.
function canAccessSchool(user, schoolId) {
    if (!user) return false;
    if (user.role === 'admin') return true;
    return user.role === 'school' && user.school_id === schoolId;
}

module.exports = {
    TOKEN,
    hashPassword,
    verifyPassword,
    validateNewPassword,
    issueSessionToken,
    issueRenderToken,
    issueDownloadToken,
    issueCallbackToken,
    verifyUploadToken,
    bearerToken,
    attachUser,
    requireAuth,
    requireRole,
    canAccessSchool
};
