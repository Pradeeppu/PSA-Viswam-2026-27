// Sends the app's two emails through Gmail (or any SMTP server) with Nodemailer:
//   1. "New upload" to the NSF admin when a school uploads a file
//   2. The report card to the principal when an upload is approved, with the guide
//      "How to read your report card". A test with several grades sends a one-page school
//      summary and a report card per grade instead of one report card.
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
function layout(title, bodyHtml, footer = 'This email was sent automatically by the NSF School Reports system.') {
    return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#F3F8F5;font-family:Arial,Helvetica,sans-serif;color:#1f2a26;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #dfe7e3;border-top:4px solid ${GREEN};">
<tr><td style="padding:24px 28px 8px;">
<div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${GREEN};font-weight:bold;">NSF School Reports</div>
<h1 style="margin:6px 0 0;font-size:20px;color:#1f2a26;">${escapeHtml(title)}</h1>
</td></tr>
<tr><td style="padding:8px 28px 24px;font-size:15px;line-height:1.55;">${bodyHtml}</td></tr>
<tr><td style="padding:14px 28px;background:#F3F8F5;font-size:12px;color:#5b6b65;">${escapeHtml(footer)}</td></tr>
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

// What each attached PDF is, for the list in the email
function describe(doc) {
    switch (doc.kind) {
        case 'summary': return ['School summary', 'One page for you: the school\'s results grade by grade and subject by subject, key takeaways and actions for this month.'];
        case 'grade': return [`Grade ${doc.grade} report card`, `For the grade ${doc.grade} teachers: the grade's results and learning gaps, a page for each subject teacher, the students who need support, and every student's result.`];
        case 'guide': return ['How to read your report card', 'A short guide that explains each part of the report card.'];
        default: return ['School report card', 'Page 1 sums up your school\'s results and suggests actions for this month. Then a page for each subject teacher, the students who need support, and every student\'s result.'];
    }
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

// A greeting only: every number is in the attached report card(s), and the attached guide
// explains how to read them, so the email does not repeat either.
// documents: [{ kind: 'card' | 'summary' | 'grade' | 'guide', grade?, path, filename }]
function reportEmail({ to, schoolName, testName, documents = [], downloadUrl }) {
    if (!to) return Promise.resolve({ status: 'FAILED', error: 'This school has no principal email address' });
    const several = documents.some(d => d.kind === 'grade');
    const subject = `Your school report card${several ? 's' : ''}${testName ? `: ${testName}` : ''} - ${schoolName}`;
    const testPhrase = testName ? `the ${testName} assessment` : 'the NSF assessment';
    // A link only helps when the server can be reached from outside this computer
    const link = downloadUrl && !isLocalAddress(downloadUrl) ? downloadUrl : null;
    const attachments = documents.map(d => ({ filename: d.filename, path: d.path, contentType: 'application/pdf' }));
    const count = documents.length === 1 ? 'One document is' : `${COUNT_WORDS[documents.length] || documents.length} documents are`;
    const linkText = several ? 'You can also download every grade in one PDF here for the next 7 days:' : 'You can also download the report card here for the next 7 days:';
    const item = (name, text) => `<tr><td style="padding:10px 0;border-bottom:1px solid #e6ece9;vertical-align:top;width:34px;"><div style="width:22px;height:22px;border-radius:4px;background:#E7F0EC;color:${GREEN};font-weight:bold;font-size:12px;text-align:center;line-height:22px;">PDF</div></td><td style="padding:10px 0;border-bottom:1px solid #e6ece9;"><strong>${escapeHtml(name)}</strong><br><span style="color:#5b6b65;">${escapeHtml(text)}</span></td></tr>`;

    const html = layout(several ? 'Your school report cards are ready' : 'Your school report card is ready', `
<p>Dear Principal,</p>
<p>Warm greetings from NorthSouth Foundation!</p>
<p>Thank you, and your teachers, for taking part in ${escapeHtml(testPhrase)} and for supporting your students through it. We are happy to share the results of <strong>${escapeHtml(schoolName)}</strong> with you.</p>
<p style="margin-bottom:4px;">${count} attached to this email:</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:0 0 18px;">
${documents.map(d => item(...describe(d))).join('\n')}
</table>
${several ? '<p>Please share each grade report card with that grade\'s teachers. A teacher who teaches one subject in several grades can also download a pack with that subject\'s page for every grade, from the School Reports website.</p>' : ''}
${link ? `<p>${escapeHtml(linkText)}</p><p>${button(link, several ? 'Download all grades' : 'Download the report card')}</p>` : ''}
<p>We hope it helps you and your teachers plan the next steps for your students. If you have any questions, simply reply to this email.</p>
<p>With warm regards,<br><strong>NorthSouth Foundation</strong><br>School Reports team</p>`, 'NorthSouth Foundation · School Reports');

    const text = `Dear Principal,\n\nWarm greetings from NorthSouth Foundation!\n\n` +
        `Thank you, and your teachers, for taking part in ${testPhrase} and for supporting your students through it. We are happy to share the results of ${schoolName} with you.\n\n` +
        `${count} attached to this email:\n` +
        documents.map(d => { const [name, text] = describe(d); return `- ${name}: ${text}\n`; }).join('') +
        (several ? "\nPlease share each grade report card with that grade's teachers. A teacher who teaches one subject in several grades can also download a pack with that subject's page for every grade, from the School Reports website.\n" : '') +
        (link ? `\n${linkText} ${link}\n` : '') +
        '\nWe hope it helps you and your teachers plan the next steps for your students. If you have any questions, simply reply to this email.\n\n' +
        'With warm regards,\nNorthSouth Foundation\nSchool Reports team\n';
    return send({ to, subject, html, text, attachments });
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
