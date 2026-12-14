// Sends the app's two emails through Gmail (or any SMTP server) with Nodemailer:
//   1. "New upload" to the NSF admin when a school uploads a file
//   2. The PDF report to the principal when an upload is approved
// Every send returns { status: 'SENT' | 'FAILED' | 'SKIPPED', error }.
const nodemailer = require('nodemailer');

const GREEN = '#31735F';

const settings = () => {
    const port = Number(process.env.SMTP_PORT) || 465;
    return {
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port,
        secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
        user: process.env.SMTP_USER || '',
        // Gmail shows app passwords in groups of four ("abcd efgh ijkl mnop"); spaces are not part of it
        pass: (process.env.SMTP_PASS || '').replace(/\s+/g, ''),
        from: process.env.MAIL_FROM || ''
    };
};

const isConfigured = () => {
    const s = settings();
    return Boolean(s.user && s.pass);
};

let transporter = null;
let transporterKey = '';
function getTransporter() {
    const s = settings();
    const key = JSON.stringify(s);
    if (!transporter || key !== transporterKey) {
        if (transporter) transporter.close();
        transporter = nodemailer.createTransport({
            host: s.host,
            port: s.port,
            secure: s.secure,
            auth: { user: s.user, pass: s.pass },
            connectionTimeout: 20000,
            greetingTimeout: 20000,
            socketTimeout: 60000
        });
        transporterKey = key;
    }
    return transporter;
}

// Turns Nodemailer errors into something an admin can act on
function explain(error) {
    if (error.code === 'EAUTH') {
        return 'Gmail refused the login. Check SMTP_USER and the 16-letter app password in SMTP_PASS';
    }
    if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(error.code)) {
        return 'Could not reach the mail server. Check the internet connection';
    }
    if (error.responseCode) return `The mail server said: ${error.response}`;
    return error.message;
}

async function send(message) {
    if (!isConfigured()) {
        return { status: 'SKIPPED', error: 'Email is not set up (SMTP_USER and SMTP_PASS in backend/.env)' };
    }
    const s = settings();
    try {
        await getTransporter().sendMail({ from: s.from || `"NSF School Reports" <${s.user}>`, ...message });
        return { status: 'SENT', error: null };
    } catch (error) {
        const detail = explain(error);
        console.error('Email error:', detail);
        return { status: 'FAILED', error: detail };
    }
}

// ---------- Message layout ----------

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Plain table-based layout: email programs ignore most CSS
function layout(title, bodyHtml) {
    return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#F3F8F5;font-family:Arial,Helvetica,sans-serif;color:#1f2a26;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #dfe7e3;border-top:4px solid ${GREEN};">
<tr><td style="padding:24px 28px 8px;">
<div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${GREEN};font-weight:bold;">NSF School Reports</div>
<h1 style="margin:6px 0 0;font-size:20px;color:#1f2a26;">${escapeHtml(title)}</h1>
</td></tr>
<tr><td style="padding:8px 28px 24px;font-size:15px;line-height:1.55;">${bodyHtml}</td></tr>
<tr><td style="padding:14px 28px;background:#F3F8F5;font-size:12px;color:#5b6b65;">This email was sent automatically by the NSF School Reports system.</td></tr>
</table>
</body></html>`;
}

const detailsTable = (rows) => `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:12px 0 18px;">${
    rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([label, value]) => `<tr>
<td style="padding:8px 0;border-bottom:1px solid #e6ece9;color:#5b6b65;width:40%;">${escapeHtml(label)}</td>
<td style="padding:8px 0;border-bottom:1px solid #e6ece9;font-weight:bold;">${escapeHtml(value)}</td></tr>`).join('')
}</table>`;

const button = (href, text) => `<a href="${escapeHtml(href)}" style="display:inline-block;padding:11px 22px;background:${GREEN};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">${escapeHtml(text)}</a>`;

const isLocalAddress = (url) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(url || '');

// ---------- The emails ----------

function reportEmail({ to, uploadId, schoolName, testName, totalStudents, pdfPath, pdfName, downloadUrl }) {
    if (!to) return Promise.resolve({ status: 'FAILED', error: 'This school has no principal email address' });
    const subject = `School report card${testName ? `: ${testName}` : ''} - ${schoolName}`;
    // A link only helps when the server can be reached from outside this computer
    const link = downloadUrl && !isLocalAddress(downloadUrl) ? downloadUrl : null;
    const html = layout('Your school report card is ready', `
<p>Dear Principal,</p>
<p>The report card for <strong>${escapeHtml(schoolName)}</strong> is attached to this email as a PDF. It shows how the students did in each subject, the skills they are strongest in, the skills to work on next, and every student's result.</p>
${detailsTable([['Test', testName], ['Students', totalStudents], ['Report number', `#${uploadId}`]])}
${link ? `<p>You can also download it here for the next 7 days:</p><p>${button(link, 'Download the report')}</p>` : ''}
<p>Regards,<br>NSF School Reports</p>`);
    const text = `Dear Principal,\n\nThe report card for ${schoolName} is attached to this email as a PDF. It shows how the students did in each subject, the skills they are strongest in, the skills to work on next, and every student's result.\n` +
        (testName ? `Test: ${testName}\n` : '') + `Students: ${totalStudents}\n` +
        (link ? `\nDownload link (7 days): ${link}\n` : '') + '\nRegards,\nNSF School Reports\n';
    return send({
        to,
        subject,
        html,
        text,
        attachments: [{ filename: pdfName, path: pdfPath, contentType: 'application/pdf' }]
    });
}

function testEmail(to) {
    const html = layout('Email is working', `<p>This is a test from NSF School Reports. If you can read this, Gmail is set up correctly and the app can send reports to principals.</p>`);
    return send({ to, subject: 'NSF School Reports: test email', html, text: 'Email is working. NSF School Reports can send reports to principals.\n' });
}

function close() {
    if (transporter) transporter.close();
    transporter = null;
}

module.exports = { isConfigured, reportEmail, testEmail, close, escapeHtml };
