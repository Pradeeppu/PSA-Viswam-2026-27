// The numbers behind a school's report card.
//
// How the results are presented (honestly, but in a way a school can act on):
//  - Students whose answer sheet is completely blank were absent. They are counted
//    separately and left out of the averages, instead of pulling them down with zeros.
//  - Each student gets a grade on the FDR / NSF scale, O (91-100%) down to D (below 30%,
//    "Needs improvement"). Grades are fixed score ranges: they say what a score means, not who
//    beat whom, and they are not pass or fail. A grade is given on the whole-number % printed
//    on the report, so the printed % and the grade always agree (90.6% prints as 91%: an O).
//  - The median is shown next to the average: a few very low scores pull the average down,
//    the median says what a typical student scored.
//  - The standard deviation (SD) shows how spread out the scores are: how far, typically, a
//    student's score is from the average. It is the sample SD (n - 1), the same as Excel's
//    STDEV.S, so anyone can check it. Two classes with the same average can be very different:
//    one with everyone near the middle (small SD), one with students far ahead and far behind
//    (large SD), which needs teaching at more than one level.
//  - The school is compared with the average of all NSF schools that took the same test,
//    because the same 40% means something different on a hard test than on an easy one.
//    The comparison is only shown when at least MIN_SCHOOLS_FOR_BENCHMARK schools took it,
//    so no other single school's result can be worked out from it. Schools are never ranked.
//  - Every subject shows its best-answered skills first, then the skills to work on, and
//    for those the wrong answer most students chose (which points at the misunderstanding).
//  - With four options, guessing alone gives about 25%. A question only counts as a strength,
//    and a wrong answer only as a shared misunderstanding, when it is clearly above that level:
//    further than guessing would reach by luck more than about 1 time in 100 (CLEAR_Z standard
//    errors). Otherwise a school where students guessed would be told about "strengths" and
//    "misunderstandings" that are only noise.
//  - When the average is near or below guessing level, the report says so plainly and presents
//    the results as a baseline to measure growth from. Where many answers are blank, it also
//    gives the share right among the questions students answered.
//  - Results are grouped by learning outcome (what the questions test). Per subject the report
//    names the outcomes most students have achieved and the Areas for Development (the weakest
//    outcomes), and lists the students with grade C or D with the 2-3 outcomes each of them
//    should work on first (the ones they got wrong that most of their classmates got right
//    come first, as those are usually quickest to fix).
//  - Grades 6, 7 and 8 sit different papers, so each grade is a section of its own; the first
//    page sums up the whole school (grades.js).
//  Nothing is hidden or rescaled: the overall average is always on the first page.

const { subjectColumns, normalize } = require('./validate-upload');
const { answerOptions, subjectsOf } = require('./answer-key');
const { keyGrades, questionsFor, parseGrade, listGrades } = require('./grades');

// The FDR / NSF grading scale, lowest first. "grade" is what is printed; "name" describes it.
const BANDS = [
    { key: 'd', grade: 'D', name: 'Needs improvement', min: 0, range: 'below 30%' },
    { key: 'c', grade: 'C', name: 'Below average', min: 30, range: '30 to 39%' },
    { key: 'c_plus', grade: 'C+', name: 'Average', min: 40, range: '40 to 49%' },
    { key: 'b', grade: 'B', name: 'Above average', min: 50, range: '50 to 59%' },
    { key: 'b_plus', grade: 'B+', name: 'Good', min: 60, range: '60 to 69%' },
    { key: 'a', grade: 'A', name: 'Very good', min: 70, range: '70 to 79%' },
    { key: 'a_plus', grade: 'A+', name: 'Excellent', min: 80, range: '80 to 90%' },
    { key: 'o', grade: 'O', name: 'Outstanding', min: 91, range: '91 to 100%' }
];
const GOOD_FROM = 50;    // grade B or above
const TOP_FROM = 80;     // grade A+ or O
const WIDE_SPREAD = 20;  // SD in points above which the class is described as widely spread
const NARROW_SPREAD = 10; // SD in points below which scores are described as close together
const MIN_SCHOOLS_FOR_BENCHMARK = 3;
const CHANCE_LEVEL = 25; // % right by guessing on a four-option question
const SHORT_LIST = 5;    // strengths and focus areas shown
const CLEAR_GAP = 5;     // points between sections (or subjects) before one is called the highest
const CLEAR_Z = 2.5;     // standard errors above guessing before a result counts as clearly above it
const MISUNDERSTOOD_Z = 3; // stricter for a wrong answer: telling teachers about a misunderstanding that is not there costs more
const MISUNDERSTOOD_MIN = 30; // % choosing one wrong answer, at least, before it is called a misunderstanding
const NEAR_CHANCE = 5;   // points above guessing level that still count as "close to guessing"
const BLANKS_NOTE = 10;  // % of answers blank before the report mentions it
const AOD_COUNT = 5;     // Areas for Development shown per subject
const ACHIEVED_COUNT = 3; // learning outcomes shown as achieved per subject
const STUDENT_FOCUS = 3; // learning outcomes listed for each student needing attention
const ATTENTION = ['d', 'c']; // grades C and D: students needing attention

const round1 = (n) => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 10) / 10);
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Grade key for a % score, given on the whole-number % the report prints
function bandFor(score) {
    if (score === null || score === undefined || Number.isNaN(Number(score))) return null;
    const shown = Math.round(Number(score));
    let band = BANDS[0];
    for (const b of BANDS) if (shown >= b.min) band = b;
    return band.key;
}

// Sample standard deviation (n - 1), as Excel's STDEV.S; null below 2 values
function standardDeviation(values) {
    if (values.length < 2) return null;
    const m = mean(values);
    return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1));
}

// The % a result must reach to be clearly above guessing, for n students
function clearlyAboveLevel(chance, n, z = CLEAR_Z) {
    if (!n) return Infinity;
    const p = chance / 100;
    return chance + z * Math.sqrt((p * (1 - p)) / n) * 100;
}

const parseJson = (value, fallback) => {
    if (value && typeof value === 'object') return value;
    try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
};

const byClassThenRoll = (a, b) =>
    String(a.class || '').localeCompare(String(b.class || ''), 'en', { numeric: true }) ||
    String(a.roll || '').localeCompare(String(b.roll || ''), 'en', { numeric: true }) ||
    String(a.name || '').localeCompare(String(b.name || ''));

// ---------- Scoring each student ----------

// The grade a stored student was marked in (null for a key without grades)
function studentGrade(student, grades) {
    if (!grades.length) return null;
    const grade = parseGrade(student.class);
    if (grade && grades.includes(grade)) return grade;
    return grades.length === 1 && !String(student.class || '').trim() ? grades[0] : null;
}

// Answer-key uploads: marks per subject from the options each student chose, with the
// questions of the student's own grade
function scoreWithKey(students, allQuestions) {
    const grades = keyGrades(allQuestions);
    return students.map((s) => {
        const grade = studentGrade(s, grades);
        const questions = grades.length ? (grade ? questionsFor(allQuestions, grade) : []) : allQuestions;
        const subjects = subjectsOf(questions);
        const answers = parseJson(s.answers, {});
        const answered = questions.filter(q => answers[q.code]).length;
        const absent = answered === 0;
        const got = Object.fromEntries(subjects.map(x => [x, 0]));
        const max = Object.fromEntries(subjects.map(x => [x, 0]));
        for (const q of questions) {
            max[q.subject] += q.marks;
            if (answers[q.code] && q.correct.includes(answers[q.code])) got[q.subject] += q.marks;
        }
        const total = subjects.reduce((n, x) => n + max[x], 0) || 1;
        const scored = subjects.reduce((n, x) => n + got[x], 0);
        return {
            roll: s.roll_number || '',
            name: s.student_name || '',
            class: s.class || '',
            grade,
            absent,
            answers,
            subjects: Object.fromEntries(subjects.map(x => [x, absent ? null : round1((got[x] / max[x]) * 100)])),
            overall: absent ? null : round1((scored / total) * 100)
        };
    });
}

// Older uploads that already hold scores: one numeric column per subject
function scoreFromColumns(students) {
    const rows = students.map(s => parseJson(s.response_data, {}));
    const overallColumn = Object.keys(rows[0] || {}).find(h => ['% score', 'overall', 'overall %', 'total %', 'percentage'].includes(normalize(h)));
    const subjects = subjectColumns(rows).filter(h => h !== overallColumn);
    const asPercent = rows.every(r => subjects.every(h => r[h] === undefined || r[h] === '' || (Number(r[h]) >= 0 && Number(r[h]) <= 100)));
    return {
        subjects,
        scored: students.map((s, i) => {
            const values = Object.fromEntries(subjects.map(h => {
                const v = rows[i][h];
                return [h, v === undefined || v === null || String(v).trim() === '' || isNaN(Number(v)) ? null : Number(v)];
            }));
            const present = Object.values(values).filter(v => v !== null);
            let overall = overallColumn && !isNaN(Number(rows[i][overallColumn])) && String(rows[i][overallColumn]).trim() !== ''
                ? Number(rows[i][overallColumn]) : null;
            if (overall === null && asPercent && present.length) overall = mean(present);
            return {
                roll: s.roll_number || '',
                name: s.student_name || '',
                class: s.class || '',
                absent: present.length === 0 && overall === null,
                subjects: values,
                overall: round1(overall)
            };
        }),
        asPercent
    };
}

// School average overall and per subject (absent students left out)
function summarise(scored, subjects) {
    const present = scored.filter(s => !s.absent);
    const overall = present.map(s => s.overall).filter(v => v !== null);
    return {
        assessed: present.length,
        mean: round1(mean(overall)),
        median: round1(median(overall)),
        sd: round1(standardDeviation(overall)),
        subjects: Object.fromEntries(subjects.map(x => [x, round1(mean(present.map(s => s.subjects[x]).filter(v => v !== null && v !== undefined)))]))
    };
}

// ---------- Questions (key uploads only) ----------

function analyseQuestions(scored, questions) {
    const present = scored.filter(s => !s.absent);
    const options = answerOptions(questions);
    const chance = 100 / options.length;
    const clearLevel = clearlyAboveLevel(chance, present.length);
    const wrongLevel = Math.max(MISUNDERSTOOD_MIN, clearlyAboveLevel(chance, present.length, MISUNDERSTOOD_Z));
    return questions.map((q) => {
        const counts = Object.fromEntries(options.map(o => [o, 0]));
        let blank = 0;
        for (const s of present) {
            const a = s.answers[q.code];
            if (!a) blank++;
            else if (counts[a] !== undefined) counts[a]++;
        }
        const n = present.length || 1;
        const right = q.correct.reduce((sum, o) => sum + (counts[o] || 0), 0);
        const wrong = options.filter(o => !q.correct.includes(o)).map(o => ({ option: o, pct: round1((counts[o] / n) * 100) }))
            .sort((a, b) => b.pct - a.pct);
        const result = {
            code: q.code,
            subject: q.subject,
            skill: q.skill || '',
            correct: q.correct.join('/'),
            pct_correct: round1((right / n) * 100),
            pct_blank: round1((blank / n) * 100),
            top_wrong: wrong[0] && wrong[0].pct > 0 ? wrong[0] : null,
            // More students right than guessing would explain
            above_chance: (right / n) * 100 >= clearLevel
        };
        // One wrong answer chosen by more students than the right one, by a good share of them, and
        // clearly more often than guessing would: a shared misunderstanding rather than noise
        result.misunderstood = !!result.top_wrong && result.top_wrong.pct >= wrongLevel
            && result.top_wrong.pct > result.pct_correct;
        return result;
    });
}

// ---------- Sentences for the first page ----------

const pct = (n) => `${Math.round(n)}%`;
const list = (items) => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function findings(r) {
    const out = [];
    // "The school average", or "The grade 7 average" in a report with several grades
    const average = r.scope === 'grade' ? `The grade ${r.grade} average` : 'The school average';
    const p = r.participation;
    if (p.absent > 0) {
        out.push(`${p.assessed} of ${p.listed} students took the test. ${plural(p.absent, 'answer sheet was', 'answer sheets were')} blank; ${p.absent === 1 ? 'that student is' : 'those students are'} counted as absent and left out of the averages.`);
    }

    const o = r.overall;
    if (o.mean !== null) {
        if (r.benchmark) {
            const diff = o.mean - r.benchmark.mean;
            const others = `the average of the ${r.benchmark.schools} NSF schools that took this test`;
            if (diff >= 1) out.push(`${average} is ${pct(o.mean)}, ${Math.round(diff)} point${Math.round(diff) === 1 ? '' : 's'} above ${others} (${pct(r.benchmark.mean)}).`);
            else if (diff > -1) out.push(`${average} is ${pct(o.mean)}, in line with ${others} (${pct(r.benchmark.mean)}).`);
            else out.push(`${average} is ${pct(o.mean)}. For comparison, ${others} is ${pct(r.benchmark.mean)}.`);
            const above = r.subjects.filter(s => s.benchmark !== null && s.mean !== null && s.mean - s.benchmark >= 1).map(s => s.name);
            if (above.length && above.length < r.subjects.length) out.push(`Above the NSF average in ${list(above)}.`);
        } else {
            out.push(`${average} is ${pct(o.mean)}, and half of the students scored ${pct(o.median)} or more.`);
        }
    }

    // How spread out the scores are, only when it says something a teacher can act on
    if (o.sd !== null && o.assessed >= 5) {
        const low = Math.max(0, o.mean - o.sd), high = Math.min(100, o.mean + o.sd);
        const range = pct(low) === pct(high) ? `nearly everyone scored about ${pct(o.mean)}` : `most students scored between ${pct(low)} and ${pct(high)}`;
        if (o.sd >= WIDE_SPREAD) {
            out.push(`Scores are widely spread (standard deviation ${Math.round(o.sd)} points; ${range}). Some students are well ahead and others far behind, so teaching at one level will not suit everyone: grouping students by level can help.`);
        } else if (o.sd <= NARROW_SPREAD) {
            out.push(`Scores are close together (standard deviation ${Math.round(o.sd)} points; ${range}), so most students are at a similar level and whole-class teaching can reach them.`);
        }
    }

    // Near or below guessing level: say so, and treat the results as a baseline
    // (Not when the answers students did give are mostly right and the average is low only because of blanks)
    const answeredRight = r.answers ? r.answers.right_of_answered : null;
    const nearChance = r.mode === 'key' && o.mean !== null && o.mean <= r.chance_level + NEAR_CHANCE
        && (answeredRight === null || answeredRight <= r.chance_level + NEAR_CHANCE);
    if (nearChance) {
        out.push(`With ${r.options} answer options, picking at random gives about ${r.chance_level}%. ${average} is ${o.mean < r.chance_level ? 'below' : 'close to'} that level, so these scores say little yet about what each student knows. They are best used as a starting point (a baseline): the next test will show how far students have come from here.`);
    }
    if (r.answers && r.answers.blank_pct >= BLANKS_NOTE && r.answers.right_of_answered !== null) {
        const knowMore = r.answers.right_of_answered > r.chance_level + NEAR_CHANCE;
        out.push(`${pct(r.answers.blank_pct)} of the answers were left blank${r.answers.blanks_at_end ? ', mostly in the last questions of each section' : ''}. Of the questions students did answer, ${pct(r.answers.right_of_answered)} were right${knowMore ? ': the average is low mainly because questions were left unanswered, so helping students finish the paper is a good first step' : ''}.`);
    }

    // Subjects a few points apart are within normal variation, so only a clear lead is mentioned
    const ranked = r.subjects.filter(s => s.mean !== null).sort((a, b) => b.mean - a.mean);
    if (ranked.length > 1 && ranked[0].mean - ranked[1].mean >= CLEAR_GAP) {
        out.push(`${ranked[0].name} is the strongest subject, with an average of ${pct(ranked[0].mean)}.`);
    } else if (ranked.length > 1 && !nearChance) {
        // "Close" only when the whole range is small; otherwise just the averages, and the
        // weakest subject is named further down
        const close = ranked[0].mean - ranked[ranked.length - 1].mean < CLEAR_GAP;
        out.push(`${close ? 'The subjects are close to each other' : 'Subject averages'}: ${list(ranked.map(s => `${s.name} ${pct(s.mean)}`))}.`);
    }

    if (r.questions.length) {
        const mostly = r.questions.filter(q => q.pct_correct >= 50);
        const clear = r.questions.filter(q => q.above_chance).sort((a, b) => b.pct_correct - a.pct_correct);
        if (mostly.length) out.push(`${mostly.length} of the ${r.questions.length} questions were answered correctly by at least half of the students.`);
        else if (clear.length) out.push(`${plural(clear.length, 'question was', 'questions were')} answered correctly by clearly more students than guessing would explain, such as ${clear[0].code} (${clear[0].skill || clear[0].subject}, ${pct(clear[0].pct_correct)} correct). These are skills students have started to build.`);
        else out.push('No question was answered correctly by clearly more students than guessing would explain yet. The question-by-question pages show where each question stands.');
    }

    if (o.mean !== null) {
        const fifty = o.bands.filter(b => b.min >= GOOD_FROM).reduce((n, b) => n + b.count, 0);
        const top = o.bands.filter(b => b.min >= TOP_FROM).reduce((n, b) => n + b.count, 0);
        if (fifty > 0) out.push(`${plural(fifty, 'student', 'students')} (${pct((fifty / o.assessed) * 100)}) got grade B or above (50% or more)${top ? `, and ${top} of them A+ or O (80% or more)` : ''}.`);
        else out.push(`The highest score was ${pct(o.highest)}.`);
    }

    // Sections a few points apart are within normal variation, so only a clear gap is mentioned
    const sections = r.classes.filter(c => c.mean !== null).sort((a, b) => b.mean - a.mean);
    if (sections.length > 1 && sections[0].mean - sections[1].mean >= CLEAR_GAP) {
        out.push(`Class ${sections[0].name} has the highest average (${pct(sections[0].mean)}); its teaching approach may be worth sharing with the other sections.`);
    }

    const misread = r.questions.filter(q => q.misunderstood);
    if (misread.length > r.questions.length / 3) {
        // Across much of the paper this is not one idea to fix, so the report does not promise a quick fix
        out.push(`In ${misread.length} of the ${r.questions.length} questions more students chose one particular wrong answer than the right one. Across so much of the paper this points to gaps in the basics more than to single misunderstandings; the Areas for development under "Focus areas" show where to start.`);
    } else if (misread.length) {
        out.push(`In ${plural(misread.length, 'question', 'questions')} more students chose one particular wrong answer than the right one. These point to a specific misunderstanding that one lesson can often clear up (see "Focus areas").`);
    } else if (ranked.length > 1 && ranked[0].mean - ranked[ranked.length - 1].mean >= CLEAR_GAP) {
        out.push(`The most room to grow is in ${ranked[ranked.length - 1].name}; "Focus areas" lists the learning outcomes to start with.`);
    }
    return out;
}

// ---------- Learning outcomes ----------

const outcomeName = (q) => q.skill || `Question ${q.code}`;

// Per subject: each learning outcome with the share of right answers over its questions
function learningOutcomes(questions, subject, students) {
    const groups = new Map();
    for (const q of questions.filter(x => x.subject === subject)) {
        const name = outcomeName(q);
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(q);
    }
    return [...groups.entries()].map(([name, qs]) => {
        const misread = qs.filter(q => q.misunderstood).sort((a, b) => b.top_wrong.pct - a.top_wrong.pct)[0] || null;
        return {
            name,
            named: !!qs[0].skill,
            questions: qs.map(q => q.code),
            pct_correct: round1(mean(qs.map(q => q.pct_correct))),
            // Clearly above guessing over all the answers to its questions
            above_chance: mean(qs.map(q => q.pct_correct)) >= clearlyAboveLevel(100 / (qs[0].options || 4), students * qs.length),
            misunderstood: misread ? { code: misread.code, option: misread.top_wrong.option, pct: misread.top_wrong.pct, correct: misread.correct } : null
        };
    });
}

// The 2-3 learning outcomes one student should work on first in a subject: the ones they got
// most wrong; among equals, the ones most classmates got right (usually the quickest to fix)
function studentFocus(student, questions, subject, outcomes) {
    const byName = new Map(outcomes.map(o => [o.name, o]));
    const mine = new Map();
    for (const q of questions.filter(x => x.subject === subject)) {
        const name = outcomeName(q);
        const m = mine.get(name) || { got: 0, max: 0 };
        m.max += q.marks;
        const a = student.answers[q.code];
        if (a && q.correct.includes(a)) m.got += q.marks;
        mine.set(name, m);
    }
    const missed = [...mine.entries()]
        .map(([name, m]) => ({ name, pct: (m.got / m.max) * 100, others: byName.get(name) ? byName.get(name).pct_correct : 0 }))
        .filter(x => x.pct < 100)
        .sort((a, b) => a.pct - b.pct || b.others - a.others);
    const weak = missed.filter(x => x.pct < 50);
    return (weak.length ? weak : missed).slice(0, STUDENT_FOCUS).map(x => x.name);
}

// ---------- One group of students sitting the same paper ----------

/**
 * The report for one paper: the whole upload, or one grade of it.
 * @param {object} args
 * @param {object[]} args.scored students scored (scoreWithKey / scoreFromColumns)
 * @param {object[]} args.keyQuestions the key's questions for this paper ([] for a scores file)
 * @param {string[]} args.subjects
 * @param {boolean} args.asPercent
 * @param {object[][]} args.peerScored other schools' students, scored, for the benchmark
 * @param {object} args.common fields every section shares (mode, chance_level, options)
 */
function buildSection({ scored, keyQuestions, subjects, asPercent, peerScored = [], common, scope = 'school', grade = null }) {
    const withKey = keyQuestions.length > 0;
    const options = withKey ? answerOptions(keyQuestions).length : 4;
    const questions = withKey ? analyseQuestions(scored, keyQuestions).map(q => ({ ...q, options })) : [];
    const school = summarise(scored, subjects);
    const present = scored.filter(s => !s.absent && s.overall !== null);

    // Benchmark: average of school averages, this school included
    let benchmark = null;
    if (withKey && peerScored.length + 1 >= MIN_SCHOOLS_FOR_BENCHMARK) {
        const all = [school, ...peerScored.map(p => summarise(p, subjects))].filter(x => x.mean !== null);
        if (all.length >= MIN_SCHOOLS_FOR_BENCHMARK) {
            benchmark = {
                schools: all.length,
                mean: round1(mean(all.map(x => x.mean))),
                subjects: Object.fromEntries(subjects.map(x => [x, round1(mean(all.map(y => y.subjects[x]).filter(v => v !== null && v !== undefined)))]))
            };
        }
    }

    // Blank answers among the students who took the test, and how many of the answered ones were right
    let answers = null;
    if (withKey) {
        const sheets = scored.filter(s => !s.absent);
        const cells = sheets.length * keyQuestions.length;
        let blank = 0, right = 0, first = 0, last = 0, firstCells = 0, lastCells = 0;
        for (const s of sheets) {
            for (const q of keyQuestions) {
                const a = s.answers[q.code];
                if (!a) blank++;
                else if (q.correct.includes(a)) right++;
            }
        }
        for (const subject of subjects) {
            const qs = keyQuestions.filter(q => q.subject === subject);
            const third = Math.max(1, Math.floor(qs.length / 3));
            for (const s of sheets) {
                qs.slice(0, third).forEach(q => { firstCells++; if (!s.answers[q.code]) first++; });
                qs.slice(-third).forEach(q => { lastCells++; if (!s.answers[q.code]) last++; });
            }
        }
        answers = {
            blank_pct: cells ? round1((blank / cells) * 100) : 0,
            right_of_answered: cells - blank ? round1((right / (cells - blank)) * 100) : null,
            blanks_at_end: !!(lastCells && firstCells && last / lastCells >= 0.2 && last / lastCells > 2 * (first / firstCells))
        };
    }

    const sortedQuestions = [...questions].sort((a, b) => b.pct_correct - a.pct_correct);
    const shortList = Math.min(SHORT_LIST, Math.floor(questions.length / 2));
    const strengths = sortedQuestions.slice(0, shortList);
    const focus = sortedQuestions.slice(-shortList).reverse();
    // Only questions clearly above guessing are tagged as strengths in the skill-by-skill tables
    const tag = new Map([...strengths.filter(q => q.above_chance).map(q => [q.code, 'strength']), ...focus.map(q => [q.code, 'focus'])]);

    const classNames = [...new Set(present.map(s => s.class).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const classes = classNames.map((name) => {
        const sum = summarise(scored.filter(s => s.class === name), subjects);
        return { name, students: sum.assessed, mean: sum.mean, subjects: sum.subjects };
    });

    const outcomes = Object.fromEntries(subjects.map(x => [x, withKey ? learningOutcomes(questions, x, present.length) : []]));
    const overallScores = present.map(s => s.overall);

    const section = {
        ...common,
        scope,
        grade,
        as_percent: asPercent,
        answers,
        participation: { listed: scored.length, assessed: school.assessed, absent: scored.filter(s => s.absent).length },
        overall: {
            assessed: overallScores.length,
            mean: school.mean,
            median: school.median,
            sd: school.sd,
            highest: overallScores.length ? Math.max(...overallScores) : null,
            band: bandFor(school.mean),
            bands: gradeCounts(present)
        },
        subjects: subjects.map((name) => {
            const qs = questions.filter(q => q.subject === name).sort((a, b) => b.pct_correct - a.pct_correct);
            const values = present.map(s => s.subjects[name]).filter(v => v !== null && v !== undefined);
            const los = [...outcomes[name]].sort((a, b) => b.pct_correct - a.pct_correct);
            const aodCount = Math.min(AOD_COUNT, Math.max(1, Math.floor(los.length / 2)));
            return {
                name,
                questions: qs.length,
                mean: school.subjects[name],
                median: round1(median(values)),
                sd: round1(standardDeviation(values)),
                band: asPercent ? bandFor(school.subjects[name]) : null,
                benchmark: benchmark ? benchmark.subjects[name] : null,
                best: qs[0] || null,
                weakest: qs.length > 1 ? qs[qs.length - 1] : null,
                outcomes: los,
                // Achieved: the best outcomes, only when clearly above guessing
                achieved: los.length > 1 ? los.slice(0, ACHIEVED_COUNT).filter(o => o.above_chance && o.pct_correct >= GOOD_FROM) : [],
                // Areas for Development: the weakest outcomes, weakest first
                aod: los.length > 1 ? los.slice(-aodCount).reverse() : []
            };
        }),
        questions: questions.map(q => ({ ...q, tag: tag.get(q.code) || null })),
        strengths,
        // False when no question is clearly above guessing: the report then calls them "closest to secure"
        strengths_clear: strengths.some(q => q.above_chance),
        focus,
        classes,
        benchmark,
        students: scored.map(({ answers: _answers, ...s }) => ({
            ...s,
            band: asPercent ? bandFor(s.overall) : null,
            grades: Object.fromEntries(subjects.map(x => [x, asPercent ? bandFor(s.subjects[x]) : null]))
        })).sort(byClassThenRoll)
    };

    // Students needing attention: grade C or D overall, and per subject with their focus outcomes
    section.attention = asPercent ? {
        overall: present.filter(s => ATTENTION.includes(bandFor(s.overall))).sort(byClassThenRoll).map(s => ({
            roll: s.roll, name: s.name, class: s.class, overall: s.overall, band: bandFor(s.overall),
            subjects: subjects.filter(x => ATTENTION.includes(bandFor(s.subjects[x])))
        })),
        subjects: subjects.map(x => ({
            name: x,
            students: present.filter(s => ATTENTION.includes(bandFor(s.subjects[x]))).sort(byClassThenRoll).map(s => ({
                roll: s.roll, name: s.name, class: s.class, score: s.subjects[x], band: bandFor(s.subjects[x]),
                focus: withKey ? studentFocus(s, keyQuestions, x, outcomes[x]) : []
            }))
        }))
    } : null;

    section.top_class = (() => {
        const sections = classes.filter(c => c.mean !== null).sort((a, b) => b.mean - a.mean);
        return sections.length > 1 && sections[0].mean - sections[1].mean >= CLEAR_GAP ? sections[0].name : null;
    })();
    section.findings = findings(section);
    return section;
}

const gradeCounts = (present) => BANDS.map(b => {
    const count = present.filter(s => bandFor(s.overall) === b.key).length;
    return { key: b.key, grade: b.grade, name: b.name, range: b.range, min: b.min, count, pct: present.length ? round1((count / present.length) * 100) : 0 };
});

// First-page sentences for a school with several grades
function schoolFindings(r) {
    const out = [];
    const o = r.overall;
    const p = r.participation;
    if (p.absent > 0) out.push(`${p.assessed} of ${p.listed} students took the test; ${plural(p.absent, 'answer sheet was', 'answer sheets were')} blank and ${p.absent === 1 ? 'is' : 'are'} left out of the averages.`);
    if (o.mean !== null) out.push(`The school average across grades ${listGrades(r.test.grades)} is ${pct(o.mean)}, and half of the students scored ${pct(o.median)} or more.`);
    const ranked = r.sections.filter(x => x.overall.mean !== null).sort((a, b) => b.overall.mean - a.overall.mean);
    if (ranked.length > 1) {
        out.push(`Grade averages: ${list([...ranked].sort((a, b) => Number(a.grade) - Number(b.grade)).map(x => `grade ${x.grade} ${pct(x.overall.mean)}`))}. Each grade sat its own paper, so the grades show how each did on its own test.`);
        if (ranked[0].overall.mean - ranked[ranked.length - 1].overall.mean >= CLEAR_GAP) {
            out.push(`Grade ${ranked[ranked.length - 1].grade} has the most room to grow; its section shows the learning outcomes to start with.`);
        }
    }
    if (o.mean !== null) {
        const good = o.bands.filter(b => b.min >= GOOD_FROM).reduce((n, b) => n + b.count, 0);
        const low = o.bands.filter(b => ATTENTION.includes(b.key)).reduce((n, b) => n + b.count, 0);
        out.push(`${plural(good, 'student', 'students')} (${pct(o.assessed ? (good / o.assessed) * 100 : 0)}) got grade B or above${low ? `; ${plural(low, 'student needs', 'students need')} attention (grade C or D), listed in each grade's section with the topics to work on` : ''}.`);
    }
    return out;
}

// ---------- The whole report ----------

/**
 * @param {object} args
 * @param {object} args.upload   upload row joined with its school (school_name, district, key_name)
 * @param {object[]} args.students students rows of the upload
 * @param {object|null} args.key  the answer key ({name, class_name, questions}) or null for a scores file
 * @param {{school_id, students}[]} args.peers other schools' latest uploads for the same test
 * @param {string} args.reportDate date printed on the report
 *
 * One paper (a key without grades, or one grade): the report is that section.
 * Several grades: the report sums up the school, and report.sections holds one section per grade.
 */
function buildReport({ upload, students, key, peers = [], reportDate }) {
    const withKey = !!(key && key.questions && key.questions.length);
    const keyQuestions = withKey ? key.questions : [];
    const grades = keyGrades(keyQuestions);

    let subjects, scored, asPercent = true;
    if (withKey) {
        subjects = subjectsOf(keyQuestions);
        scored = scoreWithKey(students, keyQuestions);
    } else {
        ({ subjects, scored, asPercent } = scoreFromColumns(students));
    }
    const peerScored = withKey ? peers.map(p => scoreWithKey(p.students, keyQuestions)) : [];

    const common = {
        mode: withKey ? 'key' : 'scores',
        school: { id: upload.school_id, name: upload.school_name || upload.school_id, district: upload.district || '' },
        report_date: reportDate,
        bands: BANDS,
        chance_level: withKey ? Math.round(100 / answerOptions(keyQuestions).length) : CHANCE_LEVEL,
        options: withKey ? answerOptions(keyQuestions).length : 4
    };
    const testInfo = (qs, className) => ({
        name: withKey ? key.name : (upload.key_name || ''),
        class_name: className,
        grades,
        questions: qs.length,
        per_subject: Object.fromEntries(subjectsOf(qs).map(x => [x, qs.filter(q => q.subject === x).length]))
    });

    // Grades that have students in this upload
    const present = grades.filter(g => scored.some(s => s.grade === g));
    if (present.length <= 1) {
        const grade = present[0] || null;
        const qs = grade ? questionsFor(keyQuestions, grade) : keyQuestions;
        const section = buildSection({
            scored: grade ? scored.filter(s => s.grade === grade) : scored,
            keyQuestions: qs,
            subjects: withKey ? subjectsOf(qs) : subjects,
            asPercent,
            peerScored: peerScored.map(p => (grade ? p.filter(s => s.grade === grade) : p)),
            common
        });
        return { ...section, grade, sections: null, test: testInfo(qs, grade || (withKey ? (key.class_name || '') : '')) };
    }

    const sections = present.map((grade) => {
        const qs = questionsFor(keyQuestions, grade);
        return {
            grade,
            ...buildSection({
                scored: scored.filter(s => s.grade === grade),
                keyQuestions: qs,
                subjects: subjectsOf(qs),
                asPercent,
                peerScored: peerScored.map(p => p.filter(s => s.grade === grade)),
                common,
                scope: 'grade',
                grade
            }),
            test: testInfo(qs, grade)
        };
    });

    // The school as a whole: every student's overall % counts once, whatever their grade
    const school = summarise(scored, subjects);
    const assessed = scored.filter(s => !s.absent && s.overall !== null);
    const report = {
        ...common,
        as_percent: true,
        grade: null,
        test: { ...testInfo(keyQuestions, `${listGrades(present)}`), grades: present },
        participation: { listed: scored.length, assessed: school.assessed, absent: scored.filter(s => s.absent).length },
        overall: {
            assessed: assessed.length,
            mean: school.mean,
            median: school.median,
            sd: school.sd,
            highest: assessed.length ? Math.max(...assessed.map(s => s.overall)) : null,
            band: bandFor(school.mean),
            bands: gradeCounts(assessed)
        },
        subjects: subjects.map(name => ({
            name,
            mean: school.subjects[name],
            band: bandFor(school.subjects[name]),
            sd: round1(standardDeviation(assessed.map(s => s.subjects[name]).filter(v => v !== null && v !== undefined)))
        })),
        sections,
        benchmark: null,
        questions: [],
        classes: []
    };
    report.findings = schoolFindings(report);
    return report;
}

// What a later report card compares with ("Since the last test"): this report's averages and NSF
// averages, for the whole paper and, with several grades, for each grade
function trendSummary(report, { date = '' } = {}) {
    const part = (r) => ({
        mean: r.overall.mean,
        nsf: r.benchmark ? r.benchmark.mean : null,
        subjects: Object.fromEntries(r.subjects.map(s => [s.name, { mean: s.mean, nsf: s.benchmark ?? null }]))
    });
    return {
        test: report.test.name,
        date,
        grade: report.grade || null,
        ...part(report),
        grades: report.sections ? Object.fromEntries(report.sections.map(sec => [sec.grade, part(sec)])) : null
    };
}

module.exports = { buildReport, trendSummary, bandFor, median, standardDeviation, clearlyAboveLevel, studentFocus, BANDS, MIN_SCHOOLS_FOR_BENCHMARK };
