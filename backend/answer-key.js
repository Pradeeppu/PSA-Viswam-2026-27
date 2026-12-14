// Answer keys: reading the key NSF uploads for a test, and marking a school's answer sheet with it.
//
// Key sheet columns (matched loosely, like the student sheet):
//   Question ID | Subject | Skill | Correct answer | Marks
// "Correct answer" is one option letter (A-E), or several accepted ones written "B/C".
// Marks is optional (default 1).

const { validateRows, normalize, isBlank, capErrors } = require('./validate-upload');

const MAX_QUESTIONS = 300;
// NSF tests have 20 questions per subject (60 for Math, Science and English). Other shapes
// are allowed, with a warning, in case a test is deliberately different.
const QUESTIONS_PER_SUBJECT = 20;
const KEY_COLUMNS = {
    code: ['question id', 'question code', 'question no', 'question number', 'q id', 'qid', 'q no', 'code'],
    subject: ['subject'],
    skill: ['skill', 'skill question', 'question', 'learning outcome', 'competency', 'description', 'skill / question'],
    correct: ['correct answer', 'correct option', 'answer', 'answer key', 'key', 'correct'],
    marks: ['marks', 'mark', 'max marks', 'points']
};
const CORRECT_PATTERN = /^[A-E](\s*[/,]\s*[A-E])*$/;

// Column names: row 1 of the sheet when the reader supplies it (so a column nobody filled
// in still counts as present), plus any key seen in the rows
const headersOf = (rawRows) => [...new Set([...(rawRows.headers || []), ...rawRows.flatMap(r => Object.keys(r))])];

const findKeyColumn = (headers, kind) => headers.find(h => KEY_COLUMNS[kind].includes(normalize(h))) || null;

/**
 * @param {object[]} rawRows rows of the key sheet (sheet_to_json)
 * @returns {{ errors: string[], warnings: string[], questions: {code, subject, skill, correct: string[], marks}[] }}
 */
function parseAnswerKey(rawRows) {
    const errors = [];
    const warnings = [];
    const headers = headersOf(rawRows);
    const cols = Object.fromEntries(Object.keys(KEY_COLUMNS).map(k => [k, findKeyColumn(headers, k)]));

    const missing = ['code', 'subject', 'correct'].filter(k => !cols[k]);
    if (missing.length) {
        const names = { code: '"Question ID"', subject: '"Subject"', correct: '"Correct answer"' };
        return {
            errors: [`The answer key needs these columns: ${missing.map(k => names[k]).join(', ')} (found: ${headers.slice(0, 8).join(', ') || 'no columns'}).`],
            warnings,
            questions: []
        };
    }

    const questions = [];
    const seen = new Map();
    rawRows.forEach((row, i) => {
        if (Object.values(row).every(isBlank)) return;
        const excelRow = (row.__rowNum__ ?? i + 1) + 1;
        const code = String(row[cols.code] ?? '').trim();
        const subject = String(row[cols.subject] ?? '').trim();
        const skill = cols.skill ? String(row[cols.skill] ?? '').trim() : '';
        const correctText = String(row[cols.correct] ?? '').trim().toUpperCase();
        const marksValue = cols.marks ? row[cols.marks] : undefined;

        if (!code) { errors.push(`Row ${excelRow}: the Question ID is empty.`); return; }
        if (code.length > 20) errors.push(`Row ${excelRow}: Question ID "${code.slice(0, 20)}…" is too long (20 characters at most).`);
        const codeKey = normalize(code);
        if (seen.has(codeKey)) errors.push(`Row ${excelRow}: Question ID ${code} already appears in row ${seen.get(codeKey)}.`);
        else seen.set(codeKey, excelRow);
        if (!subject) errors.push(`Row ${excelRow}: ${code} has no subject.`);
        if (!correctText) errors.push(`Row ${excelRow}: ${code} has no correct answer.`);
        else if (!CORRECT_PATTERN.test(correctText)) errors.push(`Row ${excelRow}: ${code} correct answer "${correctText}" must be A, B, C, D or E (or several, like B/C).`);

        let marks = 1;
        if (!isBlank(marksValue)) {
            marks = Number(String(marksValue).trim());
            if (!Number.isFinite(marks) || marks <= 0 || marks > 100) {
                errors.push(`Row ${excelRow}: ${code} marks must be a number above 0 (found "${marksValue}").`);
                marks = 1;
            }
        }

        questions.push({
            code,
            subject: subject.slice(0, 60),
            skill: skill.slice(0, 300),
            correct: [...new Set(correctText.split(/\s*[/,]\s*/).filter(Boolean))],
            marks
        });
    });

    if (questions.length === 0 && errors.length === 0) errors.push('The answer key has no questions.');
    if (questions.length > MAX_QUESTIONS) errors.push(`The answer key has ${questions.length} questions; the limit is ${MAX_QUESTIONS}.`);

    const uneven = subjectsOf(questions)
        .map(s => [s, questions.filter(q => q.subject === s).length])
        .filter(([, n]) => n !== QUESTIONS_PER_SUBJECT);
    if (questions.length && uneven.length) {
        warnings.push(`NSF tests usually have ${QUESTIONS_PER_SUBJECT} questions per subject, but ${uneven.map(([s, n]) => `${s} has ${n}`).join(', ')}. If that is not intended, fix the key and upload it again.`);
    }
    return { errors: capErrors(errors), warnings, questions };
}

// Option letters schools may enter: A-D, plus E if any question uses it
function answerOptions(questions) {
    return questions.some(q => q.correct.includes('E')) ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];
}

// Subjects in the order they first appear in the key
const subjectsOf = (questions) => [...new Set(questions.map(q => q.subject))];

// The report column for one question: "M1 · Forming expression ..." (or just the code)
const questionLabel = (q) => (q.skill ? `${q.code} · ${q.skill}` : q.code);

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Checks a school's answer sheet and marks it with the key.
 * Each student's response_data holds their identity columns, a "<Subject> %" column per subject,
 * "% Score" overall, and one column per question: 100 if correct, 0 if not (so the report's
 * average for a question is the % of students who got it right).
 *
 * @returns {{ errors: string[], warnings: string[], students: object[] }}
 */
function markAnswerSheet(rawRows, schoolId, questions) {
    const base = validateRows(rawRows, schoolId, { checkScores: false });
    if (base.errors.length) return { errors: base.errors, warnings: base.warnings, students: [] };

    const errors = [];
    const warnings = [...base.warnings];
    const headers = headersOf(rawRows);
    const columnFor = new Map(questions.map(q => [q.code, headers.find(h => normalize(h) === normalize(q.code))]));

    const missing = questions.filter(q => !columnFor.get(q.code)).map(q => q.code);
    if (missing.length) {
        const shown = missing.slice(0, 15).join(', ') + (missing.length > 15 ? ` and ${missing.length - 15} more` : '');
        return {
            errors: [`These question columns are missing: ${shown}. Please use the template for this test.`],
            warnings,
            students: []
        };
    }

    const options = answerOptions(questions);
    const optionText = `${options.slice(0, -1).join(', ')} or ${options[options.length - 1]}`;
    const subjects = subjectsOf(questions);
    const blankRows = [];

    const students = base.rows.map(({ row, excelRow }, i) => {
        const identity = base.students[i];
        const answers = {};
        const obtained = Object.fromEntries(subjects.map(s => [s, 0]));
        const possible = Object.fromEntries(subjects.map(s => [s, 0]));
        const perQuestion = {};
        let answered = 0;

        for (const q of questions) {
            const raw = row[columnFor.get(q.code)];
            const answer = isBlank(raw) ? '' : String(raw).trim().toUpperCase();
            if (answer && !options.includes(answer)) {
                errors.push(`Row ${excelRow}: ${q.code} has "${String(raw).trim().slice(0, 20)}"; enter ${optionText}, or leave it empty if not attempted.`);
            }
            if (answer) answered++;
            const right = answer !== '' && q.correct.includes(answer);
            answers[q.code] = answer;
            possible[q.subject] += q.marks;
            if (right) obtained[q.subject] += q.marks;
            perQuestion[questionLabel(q)] = right ? 100 : 0;
        }
        if (answered === 0) blankRows.push(excelRow);

        const totalObtained = subjects.reduce((n, s) => n + obtained[s], 0);
        const totalPossible = subjects.reduce((n, s) => n + possible[s], 0);
        const response = {};
        for (const col of [base.cols.roll, base.cols.name, base.cols.class]) {
            if (col) response[col] = row[col];
        }
        // A completely blank sheet means the student was absent: no score rather than 0
        const absent = answered === 0;
        for (const s of subjects) response[`${s} %`] = absent ? null : round1((obtained[s] / possible[s]) * 100);
        response['% Score'] = absent ? null : round1((totalObtained / totalPossible) * 100);
        Object.assign(response, perQuestion);

        return {
            student_name: identity.student_name,
            class: identity.class,
            roll_number: identity.roll_number,
            response_data: response,
            answers
        };
    });

    if (blankRows.length) {
        const shown = blankRows.slice(0, 10).join(', ') + (blankRows.length > 10 ? ` and ${blankRows.length - 10} more` : '');
        warnings.push(`${blankRows.length} student${blankRows.length === 1 ? ' has' : 's have'} no answers filled in (row${blankRows.length === 1 ? '' : 's'} ${shown}); they are counted as absent and left out of the averages.`);
    }

    return { errors: capErrors(errors), warnings, students: errors.length ? [] : students };
}

module.exports = { parseAnswerKey, markAnswerSheet, answerOptions, subjectsOf, questionLabel, MAX_QUESTIONS, QUESTIONS_PER_SUBJECT };
