const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

// Where headless Chrome reaches this server. Always loopback; never a public URL.
function internalBaseUrl() {
    return process.env.INTERNAL_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
}

/**
 * Renders the report page for one upload and saves it as a PDF.
 * @param {number|string} uploadId
 * @param {string} outputPath
 * @param {string} renderToken short-lived token allowing this page to read only this upload's data
 */
async function generatePDF(uploadId, outputPath, renderToken) {
    if (!renderToken) throw new Error('generatePDF needs a render token');

    // Chrome's sandbox stays on unless explicitly turned off (only needed in some Linux containers run as root).
    const args = process.env.PUPPETEER_NO_SANDBOX === 'true' ? ['--no-sandbox', '--disable-setuid-sandbox'] : [];
    const browser = await puppeteer.launch({ headless: true, args });

    try {
        const page = await browser.newPage();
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

        await page.setViewport({
            width: 794, // ~210mm at 96dpi
            height: 1123, // ~297mm at 96dpi
            deviceScaleFactor: 2
        });

        const reportUrl = `${base}/report-template/report.html?id=${encodeURIComponent(uploadId)}`;
        console.log(`Rendering PDF from: ${reportUrl}`);
        await page.goto(reportUrl, { waitUntil: 'networkidle0', timeout: 60000 });

        // Give charts/fonts a moment to finish
        await new Promise(r => setTimeout(r, 1000));

        await page.pdf({
            path: outputPath,
            format: 'A4',
            printBackground: true,
            margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' }
        });

        console.log(`✅ PDF successfully generated at: ${outputPath}`);
        return true;
    } catch (error) {
        console.error('❌ Error generating PDF:', error.message);
        throw error;
    } finally {
        await browser.close();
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
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
}

module.exports = generatePDF;
