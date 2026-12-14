// The numbers behind a school's report card.
//
// How the results are presented (honestly, but in a way a school can act on):
//  - Students whose answer sheet is completely blank were absent. They are counted
//    separately and left out of the averages, instead of pulling them down with zeros.
//  - Each student is placed in a performance band with a descriptive name rather than
//    a fail grade. Bands are criterion based: they say what a score means, not who beat whom.
//  - The median is shown next to the average: a few very low scores pull the average down,
//    the median says what a typical student scored.
//  - The school is compared with the average of all NSF schools that took the same test,
//    because the same 40% means something different on a hard test than on an easy one.
//    The comparison is only shown when at least MIN_SCHOOLS_FOR_BENCHMARK schools took it,
//    so no other single school's result can be worked out from it. Schools are never ranked.
//  - Every subject shows its best-answered skills first, then the skills to work on, and
//    for those the wrong answer most students chose (which points at the misunderstanding).
//  Nothing is hidden or rescaled: the overall average is always on the first page.

const { subjectColumns, normalize } = require('./validate-upload');
const { answerOptions, subjectsOf } = require('./answer-key');

const BANDS = [
    { key: 'beginning', name: 'Beginning', min: 0, range: 'below 35%' },
    { key: 'developing', name: 'Developing', min: 35, range: '35 to 49%' },
    { key: 'proficient', name: 'Proficient', min: 50, range: '50 to 74%' },
    { key: 'advanced', name: 'Advanced', min: 75, range: '75% and above' }
];
const MIN_SCHOOLS_FOR_BENCHMARK = 3;
const CHANCE_LEVEL = 25; // % right by guessing on a four-option question
const SHORT_LIST = 5;    // strengths and focus areas shown
const CLEAR_GAP = 5;     // points between sections before one is called the highest

const round1 = (n) => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 10) / 10);
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function bandFor(score) {
    if (score === null || score === undefined) return null;
    let band = BANDS[0];
    for (const b of BANDS) if (score >= b.min) band = b;
    return band.key;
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

// Answer-key uploads: marks per subject from the options each student chose
function scoreWithKey(students, questions) {
    const subjects = subjectsOf(questions);
    return students.map((s) => {
        const answers = parseJson(s.answers, {});
        const answered = questions.filter(q => answers[q.code]).length;
        const absent = answered === 0;
        const got = Object.fromEntries(subjects.map(x => [x, 0]));
        const max = Object.fromEntries(subjects.map(x => [x, 0]));
        for (const q of questions) {
            max[q.subject] += q.marks;
            if (answers[q.code] && q.correct.includes(answers[q.code])) got[q.subject] += q.marks;
        }
        const total = subjects.reduce((n, x) => n + max[x], 0);
        const scored = subjects.reduce((n, x) => n + got[x], 0);
        return {
            roll: s.roll_number || '',
            name: s.student_name || '',
            class: s.class || '',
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
        subjects: Object.fromEntries(subjects.map(x => [x, round1(mean(present.map(s => s.subjects[x]).filter(v => v !== null)))]))
    };
}

// ---------- Questions (key uploads only) ----------

function analyseQuestions(scored, questions) {
    const present = scored.filter(s => !s.absent);
    const options = answerOptions(questions);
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
        return {
            code: q.code,
            subject: q.subject,
            skill: q.skill || '',
            correct: q.correct.join('/'),
            pct_correct: round1((right / n) * 100),
            pct_blank: round1((blank / n) * 100),
            top_wrong: wrong[0] && wrong[0].pct > 0 ? wrong[0] : null
        };
    });
}

// A wrong answer chosen by more students than the right one, and by a good share of them:
// a sign of a shared misunderstanding rather than guessing
const misunderstood = (q) => !!q.top_wrong && q.top_wrong.pct >= 30 && q.top_wrong.pct > q.pct_correct;

// ---------- Sentences for the first page ----------

const pct = (n) => `${Math.round(n)}%`;
const list = (items) => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function findings(r) {
    const out = [];
    const p = r.participation;
    if (p.absent > 0) {
        out.push(`${p.assessed} of ${p.listed} students took the test. ${plural(p.absent, 'answer sheet was', 'answer sheets were')} blank; ${p.absent === 1 ? 'that student is' : 'those students are'} counted as absent and left out of the averages.`);
    }

    const o = r.overall;
    if (o.mean !== null) {
        if (r.benchmark) {
            const diff = o.mean - r.benchmark.mean;
            const others = `the average of the ${r.benchmark.schools} NSF schools that took this test`;
            if (diff >= 1) out.push(`The school average is ${pct(o.mean)}, ${Math.round(diff)} point${Math.round(diff) === 1 ? '' : 's'} above ${others} (${pct(r.benchmark.mean)}).`);
            else if (diff > -1) out.push(`The school average is ${pct(o.mean)}, in line with ${others} (${pct(r.benchmark.mean)}).`);
            else out.push(`The school average is ${pct(o.mean)}. For comparison, ${others} is ${pct(r.benchmark.mean)}.`);
            const above = r.subjects.filter(s => s.benchmark !== null && s.mean !== null && s.mean - s.benchmark >= 1).map(s => s.name);
            if (above.length && above.length < r.subjects.length) out.push(`Above the NSF average in ${list(above)}.`);
        } else {
            out.push(`The school average is ${pct(o.mean)}, and half of the students scored ${pct(o.median)} or more.`);
        }
    }

    const ranked = r.subjects.filter(s => s.mean !== null).sort((a, b) => b.mean - a.mean);
    if (ranked.length > 1) out.push(`${ranked[0].name} is the strongest subject, with an average of ${pct(ranked[0].mean)}.`);

    if (r.questions.length) {
        const mostly = r.questions.filter(q => q.pct_correct >= 50);
        if (mostly.length) out.push(`${mostly.length} of the ${r.questions.length} questions were answered correctly by at least half of the students.`);
        else if (r.strengths[0]) out.push(`The best-answered question was ${r.strengths[0].code} (${r.strengths[0].skill || r.strengths[0].subject}), with ${pct(r.strengths[0].pct_correct)} correct.`);
    }

    if (o.mean !== null) {
        const fifty = o.bands.filter(b => b.key === 'proficient' || b.key === 'advanced').reduce((n, b) => n + b.count, 0);
        const top = o.bands.find(b => b.key === 'advanced').count;
        if (fifty > 0) out.push(`${plural(fifty, 'student', 'students')} (${pct((fifty / o.assessed) * 100)}) scored 50% or more${top ? `, and ${top} of them 75% or more` : ''}.`);
        else out.push(`The highest score was ${pct(o.highest)}.`);
    }

    // Sections a few points apart are within normal variation, so only a clear gap is mentioned
    const sections = r.classes.filter(c => c.mean !== null).sort((a, b) => b.mean - a.mean);
    if (sections.length > 1 && sections[0].mean - sections[1].mean >= CLEAR_GAP) {
        out.push(`Class ${sections[0].name} has the highest average (${pct(sections[0].mean)}); its teaching approach may be worth sharing with the other sections.`);
    }

    const misread = r.questions.filter(misunderstood);
    if (misread.length) {
        out.push(`In ${plural(misread.length, 'question', 'questions')} more students chose one particular wrong answer than the right one. These point to a specific misunderstanding that one lesson can often clear up (see "Where to focus").`);
    } else if (ranked.length > 1) {
        out.push(`The most room to grow is in ${ranked[ranked.length - 1].name}; "Where to focus" lists the skills to start with.`);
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
 */
function buildReport({ upload, students, key, peers = [], reportDate }) {
    const withKey = !!(key && key.questions && key.questions.length);
    let subjects, scored, questions = [], asPercent = true;
    if (withKey) {
        subjects = subjectsOf(key.questions);
        scored = scoreWithKey(students, key.questions);
        questions = analyseQuestions(scored, key.questions);
    } else {
        ({ subjects, scored, asPercent } = scoreFromColumns(students));
    }

    const school = summarise(scored, subjects);
    const present = scored.filter(s => !s.absent && s.overall !== null);

    // Benchmark: average of school averages, this school included
    let benchmark = null;
    if (withKey && peers.length + 1 >= MIN_SCHOOLS_FOR_BENCHMARK) {
        const all = [school, ...peers.map(p => summarise(scoreWithKey(p.students, key.questions), subjects))].filter(s => s.mean !== null);
        if (all.length >= MIN_SCHOOLS_FOR_BENCHMARK) {
            benchmark = {
                schools: all.length,
                mean: round1(mean(all.map(s => s.mean))),
                subjects: Object.fromEntries(subjects.map(x => [x, round1(mean(all.map(s => s.subjects[x]).filter(v => v !== null)))]))
            };
        }
    }

    const sortedQuestions = [...questions].sort((a, b) => b.pct_correct - a.pct_correct);
    const shortList = Math.min(SHORT_LIST, Math.floor(questions.length / 2));
    const strengths = sortedQuestions.slice(0, shortList);
    const focus = sortedQuestions.slice(-shortList).reverse();
    const tag = new Map([...strengths.map(q => [q.code, 'strength']), ...focus.map(q => [q.code, 'focus'])]);

    const classNames = [...new Set(present.map(s => s.class).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const classes = classNames.map((name) => {
        const sum = summarise(scored.filter(s => s.class === name), subjects);
        return { name, students: sum.assessed, mean: sum.mean, subjects: sum.subjects };
    });

    const overallScores = present.map(s => s.overall);
    const report = {
        mode: withKey ? 'key' : 'scores',
        as_percent: asPercent,
        school: { id: upload.school_id, name: upload.school_name || upload.school_id, district: upload.district || '' },
        test: {
            name: withKey ? key.name : (upload.key_name || ''),
            class_name: withKey ? (key.class_name || '') : '',
            questions: questions.length,
            per_subject: Object.fromEntries(subjects.map(x => [x, questions.filter(q => q.subject === x).length]))
        },
        report_date: reportDate,
        bands: BANDS,
        chance_level: withKey ? Math.round(100 / answerOptions(key.questions).length) : CHANCE_LEVEL,
        participation: { listed: scored.length, assessed: school.assessed, absent: scored.filter(s => s.absent).length },
        overall: {
            assessed: overallScores.length,
            mean: school.mean,
            median: school.median,
            highest: overallScores.length ? Math.max(...overallScores) : null,
            band: bandFor(school.mean),
            bands: BANDS.map(b => {
                const count = present.filter(s => bandFor(s.overall) === b.key).length;
                return { key: b.key, name: b.name, range: b.range, count, pct: overallScores.length ? round1((count / overallScores.length) * 100) : 0 };
            })
        },
        subjects: subjects.map((name) => {
            const qs = questions.filter(q => q.subject === name).sort((a, b) => b.pct_correct - a.pct_correct);
            const values = present.map(s => s.subjects[name]).filter(v => v !== null);
            return {
                name,
                questions: qs.length,
                mean: school.subjects[name],
                median: round1(median(values)),
                band: asPercent ? bandFor(school.subjects[name]) : null,
                benchmark: benchmark ? benchmark.subjects[name] : null,
                best: qs[0] || null,
                weakest: qs.length > 1 ? qs[qs.length - 1] : null
            };
        }),
        questions: questions.map(q => ({ ...q, tag: tag.get(q.code) || null, misunderstood: misunderstood(q) })),
        strengths,
        focus: focus.map(q => ({ ...q, misunderstood: misunderstood(q) })),
        classes,
        benchmark,
        students: scored.map(({ answers, ...s }) => ({ ...s, band: bandFor(s.overall) })).sort(byClassThenRoll)
    };
    report.top_class = (() => {
        const sections = classes.filter(c => c.mean !== null).sort((a, b) => b.mean - a.mean);
        return sections.length > 1 && sections[0].mean - sections[1].mean >= CLEAR_GAP ? sections[0].name : null;
    })();
    report.findings = findings(report);
    return report;
}

module.exports = { buildReport, bandFor, median, BANDS, MIN_SCHOOLS_FOR_BENCHMARK };
