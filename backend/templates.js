// The Excel templates NSF hands out:
//   answerKeyTemplate()     - for NSF admins: one row per question with its correct answer
//   answerSheetTemplate(k)  - for entering students' answers: one row per student, one column per question of test k
// A test for several grades has one sheet per grade ("Grade 6", "Grade 7" ...) in both files.
const { buildWorkbook, colName } = require('./xlsx-writer');
const { answerOptions, subjectsOf } = require('./answer-key');
const { keyGrades, questionsFor, listGrades } = require('./grades');

const NSF_GREEN = '31735F';
const STUDENT_ROWS = 500;

// Grade 7 questions from NSF's sample assessment, used to pre-fill the answer key template.
// NSF tests have 20 questions per subject; the sample lists skills for the first 15 of each
// and leaves 16-20 for the admin to describe.
const SAMPLE_QUESTIONS = [
    ['M1', 'Math', 'Forming expression from given context (notebook cost)'],
    ['M2', 'Math', 'Evaluating expression by substitution (total cost calculation)'],
    ['M3', 'Math', 'Modifying expression using percentage discount'],
    ['M4', 'Math', 'Addition and subtraction of integers in real-life (bank balance)'],
    ['M5', 'Math', 'Conversion between decimals and fractions'],
    ['M6', 'Math', 'Forming a linear equation from a word problem'],
    ['M7', 'Math', 'Comparing data using bar graph interpretation'],
    ['M8', 'Math', 'Identifying congruence criterion (SSS)'],
    ['M9', 'Math', 'Verifying triangle inequality rule'],
    ['M10', 'Math', 'Applying law of exponents for same base multiplication'],
    ['M11', 'Math', 'Writing a large number in exponential form'],
    ['M12', 'Math', 'Identifying trapezium by its defining property'],
    ['M13', 'Math', 'Distinguishing shapes based on side and diagonal properties (kite)'],
    ['M14', 'Math', 'Comparing diagonal properties (rectangle vs square)'],
    ['M15', 'Math', 'Reasoning congruence using RHS condition'],
    ['M16', 'Math', ''], ['M17', 'Math', ''], ['M18', 'Math', ''], ['M19', 'Math', ''], ['M20', 'Math', ''],
    ['S1', 'Science', 'Identify main nutrients and their functions (carbohydrates, proteins, fats)'],
    ['S2', 'Science', 'Recognize the nature of substances using indicators (litmus, turmeric, phenolphthalein)'],
    ['S3', 'Science', 'Identify the process of obtaining silk and wool from animals (life cycle & shearing)'],
    ['S4', 'Science', 'Interpret uniform vs. non-uniform motion using a real-life graph'],
    ['S5', 'Science', 'Differentiate between weather and climate; link to lifestyle or clothing'],
    ['S6', 'Science', 'Identify correct circuit symbol and predict bulb brightness in series connection'],
    ['S7', 'Science', 'Relate heating effect of current to devices like fuse or MCB'],
    ['S8', 'Science', 'Explain the formation of cyclones due to uneven heating of Earth'],
    ['S9', 'Science', 'Identify laws of reflection from a ray diagram or mirror example'],
    ['S10', 'Science', 'Compare images formed by concave and convex mirrors (size, orientation)'],
    ['S11', 'Science', 'Identify the type of nutrition (autotrophic, parasitic, saprophytic) with example'],
    ['S12', 'Science', 'Analyse difference between inhaled and exhaled air (oxygen & CO₂ content)'],
    ['S13', 'Science', 'Evaluate which pollination type occurs in given examples (wind, insect, self)'],
    ['S14', 'Science', 'Apply knowledge of dispersal agents (wind, water, animals) to real-life examples'],
    ['S15', 'Science', 'Evaluate effects of untreated sewage on health and environment (diseases, pollution)'],
    ['S16', 'Science', ''], ['S17', 'Science', ''], ['S18', 'Science', ''], ['S19', 'Science', ''], ['S20', 'Science', ''],
    ['E1', 'English', 'Retrieve and record information/identify key details from fiction and non-fiction'],
    ['E2', 'English', 'Comprehend literal information'],
    ['E3', 'English', 'Make inferences from the text/explain and justify inferences with evidence from the text'],
    ['E4', 'English', 'Summarise main ideas from more than one paragraph'],
    ['E5', 'English', 'Predict what might happen from details stated and implied'],
    ['E6', 'English', 'Verb'],
    ['E7', 'English', 'Preposition'],
    ['E8', 'English', 'Punctuation'],
    ['E9', 'English', 'Direct speech'],
    ['E10', 'English', 'Idioms'],
    ['E11', 'English', 'Summarise main ideas from more than one paragraph (second passage)'],
    ['E12', 'English', 'Give/explain the meaning of words in context'],
    ['E13', 'English', 'Make comparisons within the text'],
    ['E14', 'English', 'Identify/explain how information/narrative content is related and contributes to meanings as a whole'],
    ['E15', 'English', 'Identify/explain how meaning is enhanced through choice of words and phrases'],
    ['E16', 'English', ''], ['E17', 'English', ''], ['E18', 'English', ''], ['E19', 'English', ''], ['E20', 'English', '']
];

// Light header tints per subject, in order (no violet)
const SUBJECT_TINTS = ['DCEAF7', 'DFF0E3', 'FBEBCF', 'D8EFEC', 'F6E0DC', 'E8EBE4', 'E3E9F3', 'F1EDD9'];

const baseStyles = {
    title: { bold: true, size: 14, color: NSF_GREEN },
    bold: { bold: true },
    text: {},
    muted: { italic: true, color: '66706A' },
    head: { bold: true, color: 'FFFFFF', fill: NSF_GREEN, border: '24594A', align: 'center', valign: 'center', wrap: true },
    cell: { border: 'D9DDD5' },
    cellCenter: { border: 'D9DDD5', align: 'center' },
    answer: { border: 'D9DDD5', align: 'center', bold: true, color: NSF_GREEN, fill: 'F2F7F4' },
    exampleHead: { bold: true, fill: 'E7F0EC', border: 'B9BFB5' },
    exampleCell: { border: 'D9DDD5' }
};

const textRows = (lines) => lines.map(([text, style]) => ({ cells: [null, text ? { v: text, s: style || 'text' } : null], height: style === 'title' ? 24 : undefined }));

// ---------- Answer key template (admins) ----------

// Grades NSF tests together; each has its own sheet in the key and in the answer sheet
const TEMPLATE_GRADES = ['6', '7', '8'];

function answerKeyTemplate() {
    // Every grade sheet starts from the Grade 7 sample questions; NSF replaces them with each grade's paper
    const rows = [{
        height: 32,
        cells: ['Question ID', 'Subject', 'Learning outcome', 'Correct answer', 'Marks'].map(v => ({ v, s: 'head' }))
    }];
    for (const [code, subject, skill] of SAMPLE_QUESTIONS) {
        rows.push({ cells: [{ v: code, s: 'cellCenter' }, { v: subject, s: 'cell' }, { v: skill, s: 'cell' }, { v: '', s: 'answer' }, { v: 1, s: 'cellCenter' }] });
    }
    const last = SAMPLE_QUESTIONS.length + 1;
    const gradeSheet = (grade) => ({
        name: `Grade ${grade}`,
        freeze: 'A2',
        columns: [13, 14, 70, 15, 9],
        rows,
        validations: [
            {
                sqref: `D2:D${last + 600}`, type: 'list', list: ['A', 'B', 'C', 'D', 'E'], warningOnly: true,
                errorTitle: 'Option letter', error: 'Use A, B, C, D or E. For more than one accepted answer write e.g. B/C and click Yes.'
            },
            { sqref: `E2:E${last + 600}`, type: 'whole', min: 1, max: 100, errorTitle: 'Marks', error: 'Marks must be a whole number from 1 to 100.' }
        ]
    });

    const howTo = textRows([
        ['NSF answer key: how to fill in this file', 'title'],
        [''],
        ['Grades 6, 7 and 8 each sit their own paper, so each grade has its own sheet: "Grade 6", "Grade 7" and "Grade 8".'],
        ['One row per question: 60 questions per grade, 20 each for Math, Science and English.'],
        ['Every sheet starts with the Grade 7 sample questions (learning outcomes for questions 16-20 are left for you to write).'],
        ['Replace them with each grade\'s own questions. For a test taken by fewer grades, delete the sheets you do not need.', 'bold'],
        ['The sheet name gives the grade, so keep the names as "Grade 6", "Grade 7" and so on.'],
        [''],
        ['Question ID: a short code such as M1 or S12. It becomes the column heading in the answer sheet. Each grade can use the same IDs.'],
        ['Subject: Math, Science, English, Telugu... Questions with the same subject are added up into "<Subject> %".'],
        ['Learning outcome: what the question tests, in a few words ("Division of decimal numbers"). Questions testing the same'],
        ['    outcome should have exactly the same text. The report card lists the outcomes to work on, for the school and for each student.'],
        ['Correct answer: the option letter, A to E. If more than one answer is accepted, write them as B/C.'],
        ['Marks: marks for a correct answer (1 if empty).'],
        [''],
        ['Then upload this file on the "Answer keys" page, with a name for the test (for example "Baseline 2026").', 'bold'],
        ['Then download the answer sheet for the test: it has the same grade sheets. Enter each student\'s chosen options on'],
        ['the sheet of their grade and upload it for the school. The system marks every answer against this key.']
    ]);

    return buildWorkbook({
        title: 'NSF answer key template',
        styles: baseStyles,
        sheets: [
            ...TEMPLATE_GRADES.map(gradeSheet),
            { name: 'How to fill', tabColor: NSF_GREEN, showGridLines: false, columns: [3, 110], rows: howTo }
        ]
    });
}

// ---------- Answer sheet template, built from one answer key ----------

function answerSheetTemplate(key) {
    // A key with grades gets one sheet per grade, each with that grade's questions only
    const grades = keyGrades(key.questions);
    const groups = grades.length
        ? grades.map(g => ({ name: `Grade ${g}`, grade: g, questions: questionsFor(key.questions, g) }))
        : [{ name: 'Student Data', grade: null, questions: key.questions }];
    const several = groups.length > 1;
    const subjects = subjectsOf(key.questions);
    const options = answerOptions(key.questions);
    const styles = { ...baseStyles };
    subjects.forEach((s, i) => {
        const tint = SUBJECT_TINTS[i % SUBJECT_TINTS.length];
        styles[`q${i}`] = { bold: true, fill: tint, border: 'B9BFB5', align: 'center', valign: 'center' };
    });
    styles.idHead = { bold: true, color: 'FFFFFF', fill: NSF_GREEN, border: '24594A', align: 'center', valign: 'center' };
    styles.optionCell = { align: 'center', border: 'E3E6E0' };
    styles.idCell = { border: 'E3E6E0' };
    const subjectIndex = new Map(subjects.map((s, i) => [s, i]));
    const optionText = `${options.slice(0, -1).join(', ')} or ${options[options.length - 1]}`;

    // Row 1 holds the question codes and students start on row 2. The learning outcomes stay in
    // the answer key (the report takes them from there), so the sheet has no row for them.
    const studentSheet = ({ name, questions }) => {
        const header = { height: 22, cells: [{ v: 'ROLL NO', s: 'idHead' }, { v: 'NAME', s: 'idHead' }, { v: 'CLASS', s: 'idHead' }] };
        for (const q of questions) header.cells.push({ v: q.code, s: `q${subjectIndex.get(q.subject)}` });
        const rows = [header];
        const blankRow = { cells: [{ v: '', s: 'idCell' }, { v: '', s: 'idCell' }, { v: '', s: 'idCell' }, ...questions.map(() => ({ v: '', s: 'optionCell' }))] };
        for (let r = 0; r < STUDENT_ROWS; r++) rows.push(blankRow);
        return {
            name,
            freeze: 'D2',
            landscape: true,
            columns: [10, 26, 9, ...questions.map(() => 12)],
            rows,
            validations: [{
                sqref: `D2:${colName(2 + questions.length)}${1 + STUDENT_ROWS}`, type: 'list', list: options,
                errorTitle: 'Choose an option', error: `Choose ${optionText}, or leave the cell empty if the student did not answer.`
            }]
        };
    };

    const perGroup = groups.map(g => `${g.grade ? `Grade ${g.grade}: ` : ''}${g.questions.length} questions (${subjectsOf(g.questions).map(s => `${s} ${g.questions.filter(q => q.subject === s).length}`).join(', ')})`);
    const sheetNames = groups.map(g => `"${g.name}"`);
    const sheetText = several ? `the sheet of their grade (${sheetNames.slice(0, -1).join(', ')} or ${sheetNames[sheetNames.length - 1]})` : `the ${sheetNames[0]} sheet`;
    const exampleClass = grades.length ? `${grades[grades.length > 1 ? 1 : 0]}-A` : (key.class_name ? `${key.class_name}-A` : '7-A');

    const howTo = textRows([
        [`NSF answer sheet: ${key.name}`, 'title'],
        [several ? `Grades ${listGrades(grades)}, each with its own sheet and questions.` : (grades.length ? `Grade ${grades[0]}.` : (key.class_name ? `Class ${key.class_name}.` : '')), 'muted'],
        ...perGroup.map(line => [line, 'muted']),
        [''],
        [`Enter each student on ${sheetText}, starting at row 2. One student per row.`],
        [''],
        ['1. ROLL NO: the student\'s roll number. Each roll number can appear only once in a class.'],
        ['2. NAME: the student\'s full name.'],
        [grades.length
            ? `3. CLASS: the section, for example ${exampleClass}. You can leave it empty: the sheet already tells the grade.`
            : '3. CLASS: the class, for example 7. If the school has more than one section, include it, for example 7-A.'],
        [`4. Under each question code, choose the option the student marked: ${optionText} (there is a dropdown in each cell).`],
        ['    Leave the cell empty if the student did not answer that question. Do not mark answers right or wrong: the system does that.'],
        [''],
        ['Please do not:', 'bold'],
        ['- change, move or delete the question codes in row 1;'],
        ['- add totals, notes, merged cells or a second header row;'],
        [several ? '- rename the grade sheets, or put a student on the sheet of another grade.' : `- put students on another sheet. Only the ${sheetNames[0]} sheet is read.`],
        [''],
        [`Room for ${STUDENT_ROWS} students per sheet; for more, simply keep typing below. Up to 5,000 students and 10 MB per file.`],
        [''],
        ['If a student was absent, leave all of their answers empty: they are counted as absent, not as 0.'],
        [''],
        ['When the file is ready, choose the school and this test on the Upload page and upload the file.'],
        ['If something is wrong, the upload is refused with a list of the rows to fix. Fix them and upload again.'],
        ['After the upload is approved, the principal receives the school report card by email.'],
        [''],
        ['Example (do not copy these students into your file)', 'bold']
    ]);
    const exampleCodes = groups[0].questions.slice(0, 4).map(q => q.code);
    howTo.push({ cells: [null, ...['ROLL NO', 'NAME', 'CLASS', ...exampleCodes].map(v => ({ v, s: 'exampleHead' }))] });
    howTo.push({ cells: [null, { v: 1, s: 'exampleCell' }, { v: 'Anitha K', s: 'exampleCell' }, { v: exampleClass, s: 'exampleCell' }, ...exampleCodes.map((_, i) => ({ v: options[i % options.length], s: 'exampleCell' }))] });
    howTo.push({ cells: [null, { v: 2, s: 'exampleCell' }, { v: 'Ravi Teja', s: 'exampleCell' }, { v: exampleClass, s: 'exampleCell' }, ...exampleCodes.map((_, i) => ({ v: i === 1 ? '' : options[(i + 2) % options.length], s: 'exampleCell' }))] });

    return buildWorkbook({
        title: `NSF answer sheet - ${key.name}`,
        styles,
        sheets: [
            ...groups.map(studentSheet),
            { name: 'How to fill', tabColor: NSF_GREEN, showGridLines: false, columns: [3, 12, 22, 10, 10, 10, 10, 10], rows: howTo }
        ]
    });
}

module.exports = { answerKeyTemplate, answerSheetTemplate, SAMPLE_QUESTIONS };
