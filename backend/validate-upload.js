// Checks the rows of an uploaded Excel sheet and works out which columns are what.
//
// Column names are matched loosely: case, spaces, underscores and dots are ignored,
// so "ROLL NO", "Roll No." and "roll_no" are the same column.

const MAX_ROWS = 5000;
const MAX_ERRORS_SHOWN = 20;

const normalize = (key) => String(key).trim().toLowerCase().replace(/[\s_.\-]+/g, ' ').trim();

// Spellings accepted for each identity column (already normalized)
const COLUMN_ALIASES = {
    name: ['student name', 'name', 'student', 'name of the student', 'student full name'],
    class: ['class', 'grade', 'std', 'standard', 'class section', 'class/section'],
    // "Student Id" is what FDR / OMR answer sheets use (e.g. 5695420001)
    roll: ['roll number', 'roll no', 'roll', 'rollno', 'roll num', 'student id', 'studentid'],
    school: ['school id', 'school code', 'schoolid']
};

// Other non-score columns that must never be averaged as subjects
const OTHER_NON_SUBJECT = ['s no', 'sl no', 'sno', 'serial no', 'serial number', 'id',
    'admission no', 'admission number', 'section', 'gender', 'dob', 'date of birth', 'remarks',
    'paper code', 'papercode', 'paper', 'set', 'booklet', 'booklet code'];

const NON_SUBJECT = new Set([...Object.values(COLUMN_ALIASES).flat(), ...OTHER_NON_SUBJECT]);

// The row templates put under the header (question codes or skills), where ROLL NO says "Question ID" or "Skill"
const METADATA_MARKERS = new Set(['question id', 'skill', 'skills']);
const isMetadataRow = (row, rollKey) => rollKey && METADATA_MARKERS.has(String(row[rollKey] ?? '').trim().toLowerCase());

// The first spelling in the alias list wins, so a sheet with both "Roll No" and "Student Id"
// uses Roll No
function findColumn(headers, kind) {
    for (const alias of COLUMN_ALIASES[kind]) {
        const found = headers.find(h => normalize(h) === alias);
        if (found) return found;
    }
    return null;
}

const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';
const isNumeric = (v) => !isBlank(v) && !isNaN(Number(String(v).trim()));

/**
 * Columns that hold scores: not an identity/admin column, and numeric for at least one student.
 * Used by the report so roll numbers or class numbers are never averaged as marks.
 */
function subjectColumns(rows) {
    const headers = [...new Set(rows.flatMap(r => Object.keys(r)))];
    return headers.filter(h => !NON_SUBJECT.has(normalize(h)) && rows.some(r => isNumeric(r[h])));
}

// The Excel row number for messages (the header is row 1), with the sheet when the file has
// one sheet per grade: "12 (Grade 6 sheet)"
function rowLabel(row, i) {
    const n = (row.__rowNum__ ?? i + 1) + 1;
    return row.__sheet__ ? `${n} (${row.__sheet__} sheet)` : n;
}

/**
 * @param {object[]} rawRows rows from xlsx.utils.sheet_to_json (header row = Excel row 1)
 * @param {string} schoolId the school this upload is for
 * @param {{ checkScores?: boolean }} options checkScores=false when answers are marked against an answer key instead
 * @returns {{ errors: string[], warnings: string[], students: object[], rows: {row, excelRow}[], cols: object }}
 */
function validateRows(rawRows, schoolId, { checkScores = true } = {}) {
    const errors = [];
    const warnings = [];

    const headers = [...new Set(rawRows.flatMap(r => Object.keys(r)))];
    const cols = {
        name: findColumn(headers, 'name'),
        class: findColumn(headers, 'class'),
        roll: findColumn(headers, 'roll'),
        school: findColumn(headers, 'school')
    };

    // Keep the Excel row number (header is row 1) for error messages.
    // Skip the Question ID row, and rows where every cell is empty (e.g. template rows
    // below the last student whose formulas give "").
    const rows = rawRows
        .map((row, i) => ({ row, excelRow: rowLabel(row, i) }))
        .filter(({ row }) => !isMetadataRow(row, cols.roll))
        .filter(({ row }) => !Object.values(row).every(isBlank));

    // A file with one sheet per grade: students on the "Grade 6" sheet are in grade 6, so an
    // empty CLASS is filled in with the grade (a section, like 6-A, is kept as written)
    if (rows.some(({ row }) => row.__grade__)) {
        cols.class = cols.class || 'CLASS';
        for (const { row } of rows) {
            if (row.__grade__ && isBlank(row[cols.class])) row[cols.class] = row.__grade__;
        }
    }

    if (rows.length === 0) {
        return { errors: ['The file has no student rows.'], warnings, students: [], rows, cols };
    }
    if (rows.length > MAX_ROWS) {
        return { errors: [`The file has ${rows.length} rows; the limit is ${MAX_ROWS}. Please split it into smaller files.`], warnings, students: [], rows, cols };
    }
    if (!cols.name && !cols.roll) {
        return {
            errors: [`Could not find a student name or roll number column. Use a column called "student_name" or "roll_number" (found: ${headers.slice(0, 10).join(', ') || 'no columns'}).`],
            warnings,
            students: [],
            rows,
            cols
        };
    }
    // Teachers act on the report card's student lists, which an ID alone does not help with
    const namesMissing = 'so the report card will list students by roll number or ID only, and teachers will need a separate list to see who is who. To show names, add a NAME column (and a CLASS column with the section, such as 7-A).';
    if (!cols.name) warnings.push(`No student name column found, ${namesMissing}`);
    else if (rows.every(({ row }) => isBlank(row[cols.name]))) warnings.push(`The student name column is empty, ${namesMissing}`);
    if (!cols.roll) warnings.push('No roll number column found; duplicate students cannot be detected.');

    const seenRoll = new Map();
    for (const { row, excelRow } of rows) {
        const name = cols.name ? row[cols.name] : '';
        const roll = cols.roll ? row[cols.roll] : '';
        const cls = cols.class ? row[cols.class] : '';

        if (isBlank(name) && isBlank(roll)) {
            errors.push(`Row ${excelRow}: has neither a student name nor a roll number.`);
        }
        if (cols.school && !isBlank(row[cols.school]) && String(row[cols.school]).trim() !== schoolId) {
            errors.push(`Row ${excelRow}: says school "${String(row[cols.school]).trim()}" but this upload is for ${schoolId}.`);
        }
        if (!isBlank(roll)) {
            const key = `${String(cls).trim().toLowerCase()}|${String(roll).trim().toLowerCase()}`;
            if (seenRoll.has(key)) {
                const classText = isBlank(cls) ? '' : ` in class ${String(cls).trim()}`;
                errors.push(`Row ${excelRow}: roll number ${String(roll).trim()}${classText} already appears in row ${seenRoll.get(key)}.`);
            } else {
                seenRoll.set(key, excelRow);
            }
        }
    }

    if (checkScores) {
        const subjects = subjectColumns(rows.map(r => r.row));
        if (subjects.length === 0) {
            warnings.push('No columns with numeric scores were found, so the report summary will be empty.');
        }
        for (const col of subjects) {
            const negative = rows.find(({ row }) => isNumeric(row[col]) && Number(row[col]) < 0);
            if (negative) errors.push(`Row ${negative.excelRow}: "${col}" has a negative score (${negative.row[col]}).`);
        }
    }

    capErrors(errors);

    const students = rows.map(({ row }) => ({
        student_name: cols.name ? String(row[cols.name] ?? '').trim() : '',
        class: cols.class ? String(row[cols.class] ?? '').trim() : '',
        roll_number: cols.roll ? String(row[cols.roll] ?? '').trim() : '',
        response_data: row
    }));

    return { errors, warnings, students, rows, cols };
}

// Shows at most MAX_ERRORS_SHOWN problems, plus a count of the rest
function capErrors(errors) {
    if (errors.length > MAX_ERRORS_SHOWN) {
        const more = errors.length - MAX_ERRORS_SHOWN;
        errors.splice(MAX_ERRORS_SHOWN, errors.length, `...and ${more} more problem${more === 1 ? '' : 's'}.`);
    }
    return errors;
}

// Name / class / roll / school columns, which the report shows separately at the top of each student page
function identityColumns(rows) {
    const headers = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const identity = new Set([...COLUMN_ALIASES.name, ...COLUMN_ALIASES.class, ...COLUMN_ALIASES.roll, ...COLUMN_ALIASES.school]);
    return headers.filter(h => identity.has(normalize(h)));
}

module.exports = { NAME_OR_ROLL: new Set([...COLUMN_ALIASES.name, ...COLUMN_ALIASES.roll]), validateRows, rowLabel, subjectColumns, identityColumns, normalize, isBlank, capErrors, NON_SUBJECT };
