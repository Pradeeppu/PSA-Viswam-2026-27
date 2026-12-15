// Answer-sheet file names tell the upload which school and test they are for:
//   <Assessment name>_<School code>_<Academic year>.xlsx
//   e.g. "Sodhana 1_569542_2026-27.xlsx"
// The school code is the school's ID or its UDISE code. The assessment name is the name of the
// test's answer key; case, spaces and punctuation are ignored ("Sodhana1" = "Sodhana 1").
const path = require('path');

const FORMAT = 'Assessment name_School code_Academic year.xlsx, for example "Sodhana 1_SCH001_2026-27.xlsx"';

// For comparing names: lower case, letters and digits only
const squash = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// "2026-27", "2026-2027" or "2026–27" → "2026-27" (the second year must follow the first)
function academicYear(text) {
    const m = /^(20\d{2})\s*[-–]\s*(\d{2}|20\d{2})$/.exec(String(text || '').trim());
    if (!m) return null;
    const start = Number(m[1]);
    const end = m[2].length === 2 ? Math.floor(start / 100) * 100 + Number(m[2]) : Number(m[2]);
    if (end !== start + 1) return null;
    return `${start}-${String(end % 100).padStart(2, '0')}`;
}

// The academic year (April to March) a date falls in, e.g. Dec 2026 → "2026-27"
function currentAcademicYear(date = new Date()) {
    const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// { assessment, school_code, academic_year } or { error }
function parseUploadName(fileName) {
    const base = path.basename(String(fileName || ''))
        .replace(/\.(xlsx|xls)$/i, '')
        .replace(/\s*\(\d+\)$/, ''); // "… (1)" added by the browser to a second download
    const parts = base.split('_').map(p => p.trim());
    if (parts.length < 3) return { error: `The file name should be ${FORMAT}.` };
    const yearText = parts.pop();
    const code = parts.pop();
    const assessment = parts.join('_').trim();
    if (!assessment || !code) return { error: `The file name should be ${FORMAT}.` };
    const year = academicYear(yearText);
    if (!year) return { error: `"${yearText}" at the end of the file name is not an academic year. Write it like 2026-27.` };
    return { assessment, school_code: code, academic_year: year };
}

// The school with this code (its ID, or its UDISE code), from a list of schools
function findSchool(schools, code) {
    const c = String(code || '').trim().toLowerCase();
    return schools.find(s => String(s.school_id).toLowerCase() === c)
        || schools.find(s => s.udise_code && String(s.udise_code).toLowerCase() === c);
}

// The answer keys whose name matches the assessment name
const findTests = (keys, assessment) => keys.filter(k => squash(k.name) === squash(assessment));

module.exports = { FORMAT, parseUploadName, academicYear, currentAcademicYear, findSchool, findTests, squash };
