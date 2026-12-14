// Checks the Gmail settings in backend/.env by sending one test email.
// Usage (from backend/):  npm run email:test -- someone@example.org
// With no address it sends to ADMIN_EMAIL.
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const mailer = require('../mailer');

(async () => {
    const to = process.argv[2] || process.env.ADMIN_EMAIL;
    if (!to) {
        console.error('Give an address: npm run email:test -- someone@example.org');
        process.exit(1);
    }
    if (!mailer.isConfigured()) {
        console.error('Email is not set up. Fill in SMTP_USER and SMTP_PASS in backend/.env (see README, "Email").');
        process.exit(1);
    }
    console.log(`Sending a test email to ${to} ...`);
    const result = await mailer.testEmail(to);
    mailer.close();
    if (result.status === 'SENT') {
        console.log('Sent. Check the inbox (and the spam folder the first time).');
    } else {
        console.error(`Not sent: ${result.error}`);
        process.exit(1);
    }
})();
