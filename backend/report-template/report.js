// Renders the principal report from /api/report-data/:id.
// All values come from uploaded Excel files, so they are only ever inserted as text
// (textContent), never as HTML. Never use innerHTML with report data here.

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

function showError(message) {
    const p = document.createElement('p');
    p.style.color = 'red';
    p.textContent = message;
    document.body.appendChild(p);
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

async function renderReport() {
    try {
        const params = new URLSearchParams(window.location.search);
        const uploadId = params.get('id');
        if (!uploadId || !/^\d+$/.test(uploadId)) {
            showError('No valid upload ID provided');
            return;
        }

        // The PDF generator supplies an Authorization header for this request.
        const res = await fetch(`/api/report-data/${uploadId}`);
        const data = await res.json();

        if (!res.ok || !data.success) {
            showError(`Error: ${data.error || res.statusText}`);
            return;
        }

        // 1. Summary page
        document.getElementById('school-name').textContent = data.school_name || 'School Name';
        document.getElementById('report-date').textContent = data.report_date || new Date().toLocaleDateString();

        const students = data.students;
        if (!students || students.length === 0) return;

        const dataKeys = Object.keys(students[0].response_data || {});
        const summaryTable = document.getElementById('summary-table');

        // Columns where at least one student has a numeric value
        const numericKeys = dataKeys.filter(key => students.some(s => {
            const val = (s.response_data || {})[key];
            return val !== '' && !isNaN(parseFloat(val));
        }));

        if (numericKeys.length > 0) {
            numericKeys.forEach(key => {
                let total = 0;
                let count = 0;
                students.forEach(s => {
                    const val = parseFloat((s.response_data || {})[key]);
                    if (!isNaN(val)) {
                        total += val;
                        count++;
                    }
                });
                if (count > 0) {
                    const avg = (total / count).toFixed(1);
                    summaryTable.appendChild(row(cell('td', key), cell('td', avg), cell('td', getGrade(avg))));
                }
            });
        } else {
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
                infoTable.appendChild(row(cell('td', key, { bold: true }), cell('td', String(val ?? ''))));
            });

            document.body.appendChild(page);
        });
    } catch (err) {
        console.error('Render error:', err);
        showError(`Error rendering report: ${err.message}`);
    }
}

renderReport();
