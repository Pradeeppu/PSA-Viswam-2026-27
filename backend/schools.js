// School details: checking what an admin types or imports, and the Excel list of schools.
//   checkSchool(input, { withId })  - cleans one school's fields; returns { values, problems }
//   parseSchoolSheet(rows)           - reads the "Schools" sheet; returns { schools, errors }
//   schoolsWorkbook(schools)         - the Excel list (filled with the current schools) to edit and import
const { buildWorkbook } = require('./xlsx-writer');

const SCHOOL_ID_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;
const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
// UDISE+ codes are 11 digits
const UDISE_PATTERN = /^\d{11}$/;
// Phone numbers: digits with optional + ( ) - and spaces; 10 to 13 digits (with or without +91 / 0)
const PHONE_CHARS = /^\+?[\d\s()-]+$/;
const MAX_IMPORT_ROWS = 2000;

const LIMITS = { school_name: 150, udise_code: 11, contact_name: 100, phone: 20, principal_email: 254, district: 100 };

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function checkSchool(input, { withId }) {
    const values = {
        school_name: text(input.school_name),
        // Excel may hand over a UDISE code as a number, or with spaces between groups of digits
        udise_code: text(input.udise_code).replace(/[\s-]/g, ''),
        contact_name: text(input.contact_name),
        phone: text(input.phone),
        principal_email: text(input.principal_email),
        district: text(input.district)
    };
    const problems = [];
    if (withId) {
        values.school_id = text(input.school_id).toUpperCase();
        if (!SCHOOL_ID_PATTERN.test(values.school_id)) problems.push('School ID must be 2-20 letters, numbers, dashes or underscores (for example SCH004).');
    }
    if (!values.school_name) problems.push('Please enter the school name.');
    else if (values.school_name.length > LIMITS.school_name) problems.push(`The school name is too long (${LIMITS.school_name} characters at most).`);
    if (values.udise_code && !UDISE_PATTERN.test(values.udise_code)) problems.push('The UDISE code must be exactly 11 digits.');
    if (values.contact_name.length > LIMITS.contact_name) problems.push(`The contact name is too long (${LIMITS.contact_name} characters at most).`);
    if (values.phone) {
        const digits = values.phone.replace(/\D/g, '').length;
        if (!PHONE_CHARS.test(values.phone) || digits < 10 || digits > 13 || values.phone.length > LIMITS.phone) {
            problems.push('The contact number should be a 10-digit mobile or a landline with its STD code, for example 98765 43210 or 040 2345 6789.');
        }
    }
    if (!EMAIL_PATTERN.test(values.principal_email) || values.principal_email.length > LIMITS.principal_email) problems.push('Please enter a valid email ID.');
    if (values.district.length > LIMITS.district) problems.push(`The district is too long (${LIMITS.district} characters at most).`);
    return { values, problems };
}

// Column headings people are likely to use, reduced to lowercase letters and digits
const COLUMNS = {
    school_id: ['schoolid', 'id', 'schoolcode', 'code'],
    school_name: ['schoolname', 'school', 'name', 'nameoftheschool'],
    udise_code: ['udise', 'udisecode', 'udiseno', 'udisenumber', 'udiseplus', 'udisepluscode'],
    contact_name: ['contactname', 'contactperson', 'principalname', 'principal', 'contact', 'nameofcontact'],
    phone: ['contactno', 'contactnumber', 'phone', 'phoneno', 'phonenumber', 'mobile', 'mobileno', 'mobilenumber', 'contactphone'],
    principal_email: ['email', 'emailid', 'emailaddress', 'principalemail', 'mail', 'mailid'],
    district: ['district']
};
const LABELS = {
    school_id: 'School ID', school_name: 'School name', udise_code: 'UDISE code', contact_name: 'Contact name',
    phone: 'Contact number', principal_email: 'Email ID', district: 'District'
};
const ORDER = ['school_id', 'school_name', 'udise_code', 'contact_name', 'phone', 'principal_email', 'district'];

const squash = (h) => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

// rows: objects from sheet_to_json (header row = row 1), with rows.headers listing the headings
function parseSchoolSheet(rows) {
    const headers = rows.headers || Object.keys(rows[0] || {});
    const columnOf = {};
    for (const field of ORDER) {
        const found = headers.find(h => COLUMNS[field].includes(squash(h)));
        if (found) columnOf[field] = found;
    }
    const missing = ['school_id', 'school_name', 'principal_email'].filter(f => !columnOf[f]);
    if (missing.length) {
        return {
            schools: [],
            errors: [`The file needs these columns in row 1: ${missing.map(f => LABELS[f]).join(', ')}. Download the schools list from the Schools page to get the right layout.`]
        };
    }

    const errors = [];
    const schools = [];
    const seenIds = new Map();
    const seenUdise = new Map();
    rows.forEach((row, i) => {
        const line = i + 2; // row 1 is the header
        const input = {};
        for (const field of ORDER) input[field] = columnOf[field] ? row[columnOf[field]] : '';
        if (ORDER.every(f => text(input[f]) === '')) return; // blank row
        const { values, problems } = checkSchool(input, { withId: true });
        problems.forEach(p => errors.push(`Row ${line}: ${p}`));
        if (!problems.length) {
            if (seenIds.has(values.school_id)) errors.push(`Row ${line}: School ID ${values.school_id} is also on row ${seenIds.get(values.school_id)}.`);
            else seenIds.set(values.school_id, line);
            if (values.udise_code) {
                if (seenUdise.has(values.udise_code)) errors.push(`Row ${line}: UDISE code ${values.udise_code} is also on row ${seenUdise.get(values.udise_code)}.`);
                else seenUdise.set(values.udise_code, line);
            }
            schools.push({ ...values, line });
        }
    });
    if (!schools.length && !errors.length) errors.push('The file has no schools in it.');
    if (schools.length > MAX_IMPORT_ROWS) errors.push(`At most ${MAX_IMPORT_ROWS} schools per file.`);
    return { schools, errors: errors.slice(0, 50).concat(errors.length > 50 ? [`...and ${errors.length - 50} more problems.`] : []) };
}

const NSF_GREEN = '31735F';

function schoolsWorkbook(schools) {
    const styles = {
        title: { bold: true, size: 14, color: NSF_GREEN },
        text: {},
        bold: { bold: true },
        head: { bold: true, color: 'FFFFFF', fill: NSF_GREEN, border: '24594A', valign: 'center', wrap: true },
        cell: { border: 'D9DDD5' },
        // Stored as text, so Excel keeps leading zeros (UDISE codes of some states and landline numbers start with 0)
        textCell: { border: 'D9DDD5', numFmt: '@' }
    };
    const styleOf = (f) => (f === 'udise_code' || f === 'phone' ? 'textCell' : 'cell');
    const rows = [{ height: 30, cells: ORDER.map(f => ({ v: LABELS[f], s: 'head' })) }];
    for (const s of schools) {
        rows.push({ cells: ORDER.map(f => ({ v: s[f] ?? '', s: styleOf(f) })) });
    }
    // Empty bordered rows to type new schools into
    for (let i = 0; i < 200; i++) rows.push({ cells: ORDER.map(f => ({ v: '', s: styleOf(f) })) });

    const howTo = [
        ['NSF schools list: how to fill in this file', 'title'],
        [''],
        ['One school per row on the "Schools" sheet. Then upload the file on the Schools page with "Import from Excel".'],
        [''],
        ['School ID (required): a short code that never changes, for example SCH004. It is how the system matches rows.'],
        ['    A row whose School ID already exists updates that school; a new School ID adds a school.'],
        ['School name (required).'],
        ['UDISE code: the school\'s 11-digit UDISE+ code. Each code can belong to only one school.'],
        ['Contact name: the person NSF should contact, for example the principal or headmaster.'],
        ['Contact number: a 10-digit mobile, or a landline with its STD code.'],
        ['Email ID (required): the school report card is emailed here when an upload is approved.'],
        ['District.'],
        [''],
        ['When updating a school, an empty UDISE code, contact name, contact number or district keeps the value already saved.', 'bold'],
        ['If any row has a problem, nothing is saved and you get a list of the rows to fix.']
    ].map(([v, s]) => ({ cells: [null, v ? { v, s: s || 'text' } : null], height: s === 'title' ? 24 : undefined }));

    return buildWorkbook({
        title: 'NSF schools list',
        styles,
        sheets: [
            {
                name: 'Schools',
                freeze: 'C2',
                columns: [12, 40, 16, 26, 18, 34, 20],
                rows,
                validations: [{
                    sqref: `C2:C${rows.length + 500}`, type: 'textLength', min: 11, max: 11, warningOnly: true,
                    errorTitle: 'UDISE code', error: 'A UDISE code has exactly 11 digits.'
                }]
            },
            { name: 'How to fill', tabColor: NSF_GREEN, showGridLines: false, columns: [3, 110], rows: howTo }
        ]
    });
}

module.exports = { checkSchool, parseSchoolSheet, schoolsWorkbook, SCHOOL_ID_PATTERN, EMAIL_PATTERN, UDISE_PATTERN };
