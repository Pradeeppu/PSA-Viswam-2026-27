const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

// Where headless Chrome reaches this server. Always loopback; never a public URL.
function internalBaseUrl() {
    return process.env.INTERNAL_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
}

// For the page footer, which Chrome reads as HTML
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One Chrome is started on first use and shared by all PDF jobs (each gets its own tab).
// Starting and stopping Chrome per report made every approval take ~20 seconds on Windows.
let browserPromise = null;

function getBrowser() {
    if (!browserPromise) {
        // Chrome's sandbox stays on unless explicitly turned off (only needed in some Linux containers run as root).
        const args = process.env.PUPPETEER_NO_SANDBOX === 'true' ? ['--no-sandbox', '--disable-setuid-sandbox'] : [];
        browserPromise = puppeteer.launch({ headless: true, args }).then((browser) => {
            browser.on('disconnected', () => { browserPromise = null; });
            return browser;
        }).catch((error) => {
            browserPromise = null;
            throw error;
        });
    }
    return browserPromise;
}

async function closeBrowser() {
    if (!browserPromise) return;
    const pending = browserPromise;
    browserPromise = null;
    try {
        await (await pending).close();
    } catch {
        // already gone
    }
}

/**
 * Renders the report page for one upload and saves it as a PDF.
 * @param {number|string} uploadId
 * @param {string} outputPath
 * @param {string} renderToken short-lived token allowing this page to read only this upload's data
 * @param {{ guide?: boolean, snapshot?: boolean, view?: string, grade?: string, subject?: string, footer?: string }} [options]
 *   snapshot: the school report card (simple.html), every grade in one card; guide: its guide
 *   "How to read your report card"; view 'summary' / 'grade' (with grade) / 'subject' (with subject):
 *   the school summary, one grade's report card, a subject teacher's pack (see simple.js);
 *   none of these: the "Detailed report for teachers" (report.html). footer: text at the foot of each page.
 */
async function generatePDF(uploadId, outputPath, renderToken, { guide = false, snapshot = false, view = null, grade = null, subject = null, footer = null } = {}) {
    if (!renderToken) throw new Error('generatePDF needs a render token');

    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
        const base = internalBaseUrl();
        const origin = new URL(base).origin;

        // Only this server may be contacted. Anything else (e.g. a link smuggled in via uploaded data) is blocked.
        await page.setRequestInterception(true);
        page.on('request', (req) => {
            const url = req.url();
            if (url.startsWith('data:') || new URL(url).origin === origin) {
                req.continue();
            } else {
                console.warn(`Blocked report request to ${url}`);
                req.abort();
            }
        });

        // Applies to the report-data fetch the page makes. The token is not put in the URL.
        await page.setExtraHTTPHeaders({ Authorization: `Bearer ${renderToken}` });
        await page.setViewport({ width: 703, height: 1000, deviceScaleFactor: 2 }); // A4 less the page margins, at 96dpi

        const query = new URLSearchParams({ id: String(uploadId) });
        if (guide) query.set('view', 'guide');
        else if (view) query.set('view', view);
        if (grade !== null) query.set('grade', String(grade));
        if (subject !== null) query.set('subject', String(subject));
        const simple = snapshot || guide || !!view;
        const reportUrl = `${base}/report-template/${simple ? 'simple.html' : 'report.html'}?${query}`;
        await page.goto(reportUrl, { waitUntil: 'networkidle0', timeout: 60000 });

        // report.js sets data-ready="true" (or "error") on <body> when it has finished
        await page.waitForSelector('body[data-ready]', { timeout: 30000 });
        const state = await page.$eval('body', b => ({ ready: b.dataset.ready, error: b.dataset.error || '' }));
        if (state.ready !== 'true') {
            throw new Error(`Report page failed to render: ${state.error || 'unknown error'}`);
        }

        // Write to a temporary file first so a half-written PDF is never served
        const tmpPath = `${outputPath}.tmp`;
        await page.pdf({
            path: tmpPath,
            format: 'A4',
            printBackground: true,
            margin: { top: '12mm', right: '12mm', bottom: '16mm', left: '12mm' },
            // Page numbers on every page (fixed text only: no uploaded data goes in here)
            displayHeaderFooter: true,
            headerTemplate: '<span></span>',
            footerTemplate: `<div style="width:100%;padding:0 12mm;font-family:'Segoe UI',Arial,sans-serif;font-size:7.5px;color:#5B6B65;display:flex;justify-content:space-between;">
                <span>NorthSouth Foundation · ${escapeHtml(footer || (guide ? 'How to read your report card' : 'School report card'))}</span>
                <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
            </div>`
        });
        fs.renameSync(tmpPath, outputPath);

        console.log(`✅ PDF generated: ${outputPath}`);
        return true;
    } finally {
        await page.close().catch(() => {});
    }
}

// CLI usage: node scripts/generate-pdf.js <uploadId> <outputPath>   (server must be running)
if (require.main === module) {
    require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
    const { issueRenderToken } = require('../auth');
    const [uploadId, out] = process.argv.slice(2);
    if (!uploadId || !out) {
        console.log('Usage: node scripts/generate-pdf.js <uploadId> <outputPath>');
        process.exit(1);
    }
    const outputPath = path.resolve(out);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    generatePDF(uploadId, outputPath, issueRenderToken(uploadId))
        .then(() => closeBrowser().then(() => process.exit(0)))
        .catch((error) => {
            console.error('❌ Error generating PDF:', error.message);
            closeBrowser().then(() => process.exit(1));
        });
}

module.exports = generatePDF;
module.exports.closeBrowser = closeBrowser;
