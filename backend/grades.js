// Grades (school years) in one upload. NSF tests grades 6, 7 and 8 together: each grade sits its
// own paper, so the answer key gives each question a grade and every student is marked with the
// questions of their own grade. A key without grades applies to every student, as before.
//
// The grade comes from the sheet: a file can have one sheet per grade ("Grade 6", "Grade 7" ...),
// for the answer key and for the answer sheet alike. Otherwise it comes from a Grade column in the
// key, and from the Class / Grade column of the answer sheet: "7", "7A", "7-B",
// "Grade 7", "Class 7 B", "VII" and "VIIA" all mean grade 7. When the key has a single grade
// and the sheet has no class column, every student is in that grade.

const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };

// "Grade 7", "7A", "VII" -> "7"; null when no grade can be read
function parseGrade(value) {
    const text = String(value ?? '').trim().toUpperCase()
        .replace(/^(GRADE|CLASS|STD|STANDARD|GR)\b\.?\s*[-:]?\s*/, '');
    if (!text) return null;
    const number = /^(\d{1,2})(?!\d)/.exec(text);
    if (number) {
        const n = Number(number[1]);
        return n >= 1 && n <= 12 ? String(n) : null;
    }
    // Roman numerals, longest first, followed by nothing, a separator, or a one-letter section
    const roman = /^(XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)(?=$|[\s\-/(.]|[A-H]$)/.exec(text);
    return roman ? String(ROMAN[roman[1]]) : null;
}

// The grade a sheet is for, from its name: "Grade 6", "Class 7", "Std VIII" (null otherwise).
// A file can hold one sheet per grade; every row on that sheet is then in that grade.
const sheetGrade = (sheetName) => (/^\s*(grade|class|std|standard|gr)\b/i.test(String(sheetName || '')) ? parseGrade(sheetName) : null);

const byNumber = (a, b) => Number(a) - Number(b);

// The grades an answer key covers, lowest first ([] for a key without a Grade column)
const keyGrades = (questions) => [...new Set((questions || []).map(q => q.grade).filter(Boolean))].sort(byNumber);

// The questions one grade answers (all of them for a key without grades)
const questionsFor = (questions, grade) => {
    if (!keyGrades(questions).length) return questions;
    return questions.filter(q => q.grade === grade);
};

/**
 * The grade a student is marked in.
 * @returns {{ grade: string|null, error: string|null }} grade is null for a key without grades
 */
function gradeForStudent(classValue, questions) {
    const grades = keyGrades(questions);
    if (!grades.length) return { grade: null, error: null };
    const blank = String(classValue ?? '').trim() === '';
    if (blank) {
        return grades.length === 1
            ? { grade: grades[0], error: null }
            : { grade: null, error: `has no class or grade; this answer key has grades ${listGrades(grades)}, so every student needs one` };
    }
    const grade = parseGrade(classValue);
    if (!grade) return { grade: null, error: `class "${String(classValue).trim().slice(0, 20)}" does not show a grade (write it like 7, 7A or VII)` };
    if (!grades.includes(grade)) return { grade: null, error: `is in grade ${grade}, but this answer key only has grade${grades.length === 1 ? '' : 's'} ${listGrades(grades)}` };
    return { grade, error: null };
}

const listGrades = (grades) => grades.length <= 1 ? grades.join('') : `${grades.slice(0, -1).join(', ')} and ${grades[grades.length - 1]}`;

module.exports = { parseGrade, sheetGrade, keyGrades, questionsFor, gradeForStudent, listGrades };
