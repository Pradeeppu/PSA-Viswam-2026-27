// Answer keys: reading the key NSF uploads for a test, and marking a school's answer sheet with it.
//
// Key sheet columns (matched loosely, like the student sheet):
//   Grade | Question ID | Subject | Learning outcome | Correct answer | Marks
// "Correct answer" is one option letter (A-E), or several accepted ones written "B/C".
// Marks is optional (default 1). Grade is optional: with it, one key holds the papers of several
// grades (6, 7 and 8) and each student is marked with their own grade's questions (grades.js).
// The learning outcome is what a question tests ("Division of decimal numbers"); several
// questions can share one, and the report groups them by it.

const { validateRows, rowLabel, normalize, isBlank, capErrors } = require('./validate-upload');
const { parseGrade, keyGrades, questionsFor, gradeForStudent, listGrades } = require('./grades');

const MAX_QUESTIONS = 300;
// NSF tests have 20 questions per subject (60 for Math, Science and English). Other shapes
// are allowed, with a warning, in case a test is deliberately different.
const QUESTIONS_PER_SUBJECT = 20;
const KEY_COLUMNS = {
    grade: ['grade', 'class', 'std', 'standard'],
    code: ['question id', 'question code', 'question no', 'question number', 'q id', 'qid', 'q no', 'code'],
    subject: ['subject'],
    skill: ['learning outcome', 'learning outcomes', 'lo', 'topic', 'skill', 'skill question', 'question', 'competency', 'description', 'skill / question', 'learning outcome / skill'],
    correct: ['correct answer', 'correct option', 'answer', 'answer key', 'key', 'correct'],
    marks: ['marks', 'mark', 'max marks', 'points']
};
const CORRECT_PATTERN = /^[A-E](\s*[/,]\s*[A-E])*$/;

// Column names: row 1 of the sheet when the reader supplies it (so a column nobody filled
// in still counts as present), plus any key seen in the rows
const headersOf = (rawRows) => [...new Set([...(rawRows.headers || []), ...rawRows.flatMap(r => Object.keys(r))])];

// Aliases are tried in order, so "Learning outcome" wins over a "Question" text column
const findKeyColumn = (headers, kind) => {
    for (const alias of KEY_COLUMNS[kind]) {
        const found = headers.find(h => normalize(h) === alias);
        if (found) return found;
    }
    return null;
};

/**
 * @param {object[]} rawRows rows of the key sheet (sheet_to_json)
 * @returns {{ errors: string[], warnings: string[], questions: {grade, code, subject, skill, correct: string[], marks}[] }}
 *   grade is '' when the key has no Grade column; skill holds the learning outcome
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
        const excelRow = rowLabel(row, i);
        // On a "Grade 6" sheet every question is grade 6; a Grade column there must agree
        const columnGrade = cols.grade ? String(row[cols.grade] ?? '').trim() : '';
        const gradeText = columnGrade || row.__grade__ || '';
        const grade = gradeText ? parseGrade(gradeText) : '';
        if (row.__grade__ && columnGrade && parseGrade(columnGrade) && parseGrade(columnGrade) !== row.__grade__) {
            errors.push(`Row ${excelRow}: says grade ${columnGrade}, but it is on the Grade ${row.__grade__} sheet.`);
        }
        const code = String(row[cols.code] ?? '').trim();
        const subject = String(row[cols.subject] ?? '').trim();
        const skill = cols.skill ? String(row[cols.skill] ?? '').trim() : '';
        const correctText = String(row[cols.correct] ?? '').trim().toUpperCase();
        const marksValue = cols.marks ? row[cols.marks] : undefined;

        if (!code) { errors.push(`Row ${excelRow}: the Question ID is empty.`); return; }
        if (cols.grade && !gradeText) errors.push(`Row ${excelRow}: ${code} has no grade.`);
        else if (gradeText && !grade) errors.push(`Row ${excelRow}: grade "${gradeText.slice(0, 20)}" is not a grade (write it like 6, 7 or 8).`);
        if (code.length > 20) errors.push(`Row ${excelRow}: Question ID "${code.slice(0, 20)}…" is too long (20 characters at most).`);
        // Each grade's paper numbers its own questions, so an ID only has to be unique within a grade
        const codeKey = `${grade || ''}|${normalize(code)}`;
        if (seen.has(codeKey)) errors.push(`Row ${excelRow}: Question ID ${code}${grade ? ` (grade ${grade})` : ''} already appears in row ${seen.get(codeKey)}.`);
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
            grade: grade || '',
            code,
            subject: subject.slice(0, 60),
            skill: skill.slice(0, 300),
            correct: [...new Set(correctText.split(/\s*[/,]\s*/).filter(Boolean))],
            marks
        });
    });

    if (questions.length === 0 && errors.length === 0) errors.push('The answer key has no questions.');
    if (questions.length > MAX_QUESTIONS) errors.push(`The answer key has ${questions.length} questions; the limit is ${MAX_QUESTIONS}.`);

    // Questions per subject, per grade; one warning when every grade has the same shape
    const grades = keyGrades(questions);
    const shapes = (grades.length ? grades : [null]).map((grade) => {
        const qs = grade ? questionsFor(questions, grade) : questions;
        const uneven = subjectsOf(qs).map(s => [s, qs.filter(q => q.subject === s).length]).filter(([, n]) => n !== QUESTIONS_PER_SUBJECT);
        return { grade, text: uneven.map(([s, n]) => `${s} has ${n}`).join(', ') };
    }).filter(x => x.text);
    const advice = 'If that is not intended, fix the key and upload it again.';
    if (questions.length && shapes.length) {
        if (grades.length > 1 && shapes.length === grades.length && shapes.every(x => x.text === shapes[0].text)) {
            warnings.push(`NSF tests usually have ${QUESTIONS_PER_SUBJECT} questions per subject, but in every grade ${shapes[0].text}. ${advice}`);
        } else {
            shapes.forEach(x => warnings.push(`NSF tests usually have ${QUESTIONS_PER_SUBJECT} questions per subject, but ${x.grade ? `in grade ${x.grade} ` : ''}${x.text}. ${advice}`));
        }
    }
    if (questions.length && !questions.some(q => q.skill)) {
        warnings.push('No learning outcomes are filled in, so the report can only name questions by number. Add a "Learning outcome" for each question to show which topics students need to work on.');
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
    // Grades share question numbers (1, 2, 3 ...), so one column holds every grade's answer to that number
    const columnFor = new Map(questions.map(q => [q.code, headers.find(h => normalize(h) === normalize(q.code))]));

    // One sheet per grade: each sheet with students needs the columns of its own grade's questions
    const sheetProblems = (rawRows.sheets || []).flatMap((sheet) => {
        if (!base.rows.some(({ row }) => row.__sheet__ === sheet.name)) return [];
        const own = new Set(sheet.headers.map(normalize));
        const absent = [...new Set(questionsFor(questions, sheet.grade).filter(q => !own.has(normalize(q.code))).map(q => q.code))];
        if (!absent.length) return [];
        const shown = absent.slice(0, 15).join(', ') + (absent.length > 15 ? ` and ${absent.length - 15} more` : '');
        return [`The ${sheet.name} sheet has no column for ${shown}. Please use the template for this test.`];
    });
    if (sheetProblems.length) return { errors: sheetProblems, warnings, students: [] };

    // (a file with grade sheets is checked sheet by sheet above, so it needs no columns for grades it leaves out)
    const missing = rawRows.sheets ? [] : [...new Set(questions.filter(q => !columnFor.get(q.code)).map(q => q.code))];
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
    const blankRows = [];
    const multiMarked = [];

    const gradeCounts = {};

    const students = base.rows.map(({ row, excelRow }, i) => {
        const identity = base.students[i];
        const { grade, error: gradeError } = gradeForStudent(identity.class, questions);
        const who = identity.roll_number || identity.student_name;
        if (gradeError) {
            errors.push(`Row ${excelRow}: ${who ? `student ${who}` : 'the student'} ${gradeError}.`);
            return null;
        }
        // On the "Grade 6" sheet, a CLASS of 7-A is a student on the wrong sheet (or a typo)
        const classGrade = parseGrade(identity.class);
        if (row.__grade__ && classGrade && classGrade !== row.__grade__) {
            errors.push(`Row ${excelRow}: ${who ? `student ${who}` : 'the student'} has class ${identity.class}, which is grade ${classGrade}. Move them to the Grade ${classGrade} sheet, or correct the class.`);
            return null;
        }
        if (grade) gradeCounts[grade] = (gradeCounts[grade] || 0) + 1;
        const own = grade ? questionsFor(questions, grade) : questions;
        const ownSubjects = subjectsOf(own);
        const answers = {};
        const obtained = Object.fromEntries(ownSubjects.map(s => [s, 0]));
        const possible = Object.fromEntries(ownSubjects.map(s => [s, 0]));
        const perQuestion = {};
        let answered = 0;

        for (const q of own) {
            const raw = row[columnFor.get(q.code)];
            let answer = isBlank(raw) ? '' : String(raw).trim().toUpperCase();
            // OMR sheets show two or more bubbles filled as "BD" (or "B,D", "B/D"). That answer
            // is wrong, but the sheet is fine, so it is kept as marked and counted as wrong.
            const letters = answer.replace(/[\s,/]+/g, '');
            if (letters.length > 1 && [...letters].every(l => options.includes(l))) {
                answer = [...new Set(letters)].sort().join('');
                multiMarked.push(excelRow);
            } else if (answer && !options.includes(answer)) {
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

        const totalObtained = ownSubjects.reduce((n, s) => n + obtained[s], 0);
        const totalPossible = ownSubjects.reduce((n, s) => n + possible[s], 0);
        const response = {};
        for (const col of [base.cols.roll, base.cols.name, base.cols.class]) {
            if (col) response[col] = row[col];
        }
        // A completely blank sheet means the student was absent: no score rather than 0
        const absent = answered === 0;
        if (grade) response.Grade = grade;
        for (const s of ownSubjects) response[`${s} %`] = absent ? null : round1((obtained[s] / possible[s]) * 100);
        response['% Score'] = absent ? null : round1((totalObtained / totalPossible) * 100);
        Object.assign(response, perQuestion);

        return {
            student_name: identity.student_name,
            // The grade a student was marked in is kept as their class when the sheet had none
            class: identity.class || grade || '',
            roll_number: identity.roll_number,
            response_data: response,
            answers
        };
    });

    const grades = keyGrades(questions);
    if (grades.length > 1 && !errors.length) {
        const missingGrades = grades.filter(g => !gradeCounts[g]);
        if (missingGrades.length) warnings.push(`No students in grade${missingGrades.length === 1 ? '' : 's'} ${listGrades(missingGrades)}; the report covers grade${grades.length - missingGrades.length === 1 ? '' : 's'} ${listGrades(grades.filter(g => gradeCounts[g]))}.`);
    }

    if (blankRows.length) {
        const shown = blankRows.slice(0, 10).join(', ') + (blankRows.length > 10 ? ` and ${blankRows.length - 10} more` : '');
        warnings.push(`${blankRows.length} student${blankRows.length === 1 ? ' has' : 's have'} no answers filled in (row${blankRows.length === 1 ? '' : 's'} ${shown}); they are counted as absent and left out of the averages.`);
    }

    if (multiMarked.length) {
        const rowsWith = [...new Set(multiMarked)];
        const shown = rowsWith.slice(0, 10).join(', ') + (rowsWith.length > 10 ? ` and ${rowsWith.length - 10} more` : '');
        warnings.push(`${multiMarked.length} answer${multiMarked.length === 1 ? ' has' : 's have'} more than one option marked (row${rowsWith.length === 1 ? '' : 's'} ${shown}). ${multiMarked.length === 1 ? 'It is' : 'They are'} counted as wrong.`);
    }

    return { errors: capErrors(errors), warnings, students: errors.length ? [] : students.filter(Boolean) };
}

module.exports = { parseAnswerKey, markAnswerSheet, answerOptions, subjectsOf, questionLabel, MAX_QUESTIONS, QUESTIONS_PER_SUBJECT };
