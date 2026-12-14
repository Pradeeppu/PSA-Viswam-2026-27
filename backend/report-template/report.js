// Renders the principal report from /api/report-data/:id.
// All values come from uploaded Excel files, so they are only ever inserted as text
// (textContent), never as HTML. Never use innerHTML with report data here.
//
// When done, sets <body data-ready="true">, or data-ready="error" with data-error,
// so the PDF generator knows whether the page rendered properly.

function cell(tag, text, { bold = false, colSpan } = {}) {
    const el = document.createElement(tag);
    if (bold) {
        const strong = document.createElement('strong');
        strong.textContent = text;
        el.appendChild(strong);
    } else {
        el.textContent = text;
    }
    if (colSpan) el.colSpan = colSpan;
    return el;
}

function row(...cells) {
    const tr = document.createElement('tr');
    cells.forEach(c => tr.appendChild(c));
    return tr;
}

function fail(message) {
    const p = document.createElement('p');
    p.style.color = 'red';
    p.textContent = message;
    document.body.appendChild(p);
    document.body.dataset.error = message;
    document.body.dataset.ready = 'error';
}

function getGrade(score) {
    const s = parseFloat(score);
    if (isNaN(s)) return '-';
    if (s >= 90) return 'A+';
    if (s >= 80) return 'A';
    if (s >= 70) return 'B+';
    if (s >= 60) return 'B';
    if (s >= 50) return 'C';
    return 'D';
}

const isNumeric = (v) => v !== null && v !== undefined && String(v).trim() !== '' && !isNaN(Number(String(v).trim()));

async function renderReport() {
    try {
        const params = new URLSearchParams(window.location.search);
        const uploadId = params.get('id');
        if (!uploadId || !/^\d+$/.test(uploadId)) {
            fail('No valid upload ID provided');
            return;
        }

        // The PDF generator supplies an Authorization header for this request.
        const res = await fetch(`/api/report-data/${uploadId}`);
        const data = await res.json();
        if (!res.ok || !data.success) {
            fail(`Error: ${data.error || res.statusText}`);
            return;
        }

        // 1. Summary page
        document.getElementById('school-name').textContent = data.school_name || 'School Name';
        document.getElementById('report-date').textContent = data.report_date || new Date().toLocaleDateString();

        const students = data.students || [];
        // Decided by the server: score columns only, never roll numbers, class, IDs etc.
        const subjects = data.subject_columns || [];
        // Name / class / roll / school columns: already shown at the top of each student page
        const hidden = new Set(data.identity_columns || []);
        const summaryTable = document.getElementById('summary-table');

        let rowsAdded = 0;
        subjects.forEach(key => {
            const values = students.map(s => (s.response_data || {})[key]).filter(isNumeric).map(Number);
            if (values.length === 0) return;
            const avg = (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1);
            summaryTable.appendChild(row(cell('td', key), cell('td', avg), cell('td', getGrade(avg))));
            rowsAdded++;
        });
        if (rowsAdded === 0) {
            summaryTable.appendChild(row(cell('td', 'No numeric subject data found for summary.', { colSpan: 3 })));
        }

        // 2. One page per student
        const template = document.querySelector('.student-page-template');
        students.forEach(student => {
            const page = template.cloneNode(true);
            page.style.display = 'block';
            page.classList.remove('student-page-template');

            page.querySelector('.val-name').textContent = student.student_name || '';
            page.querySelector('.val-roll').textContent = student.roll_number || '';
            page.querySelector('.val-class').textContent = student.class || '';

            const infoTable = page.querySelector('.info-table');
            Object.entries(student.response_data || {}).forEach(([key, val]) => {
                if (hidden.has(key)) return;
                infoTable.appendChild(row(cell('td', key, { bold: true }), cell('td', String(val ?? ''))));
            });

            document.body.appendChild(page);
        });

        document.body.dataset.ready = 'true';
    } catch (err) {
        console.error('Render error:', err);
        fail(`Error rendering report: ${err.message}`);
    }
}

renderReport();
