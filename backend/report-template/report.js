// Renders a school's report card from /api/report-data/:id (the numbers are worked out
// on the server, in report-stats.js).
// All values come from uploaded Excel files, so they are only ever inserted as text
// (textContent / text nodes), never as HTML. Never use innerHTML with report data here.
//
// When done, sets <body data-ready="true">, or data-ready="error" with data-error,
// so the PDF generator knows whether the page rendered properly.

// ---------- Small DOM helper (text only) ----------

function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') Object.assign(el.style, v);
        else if (k === 'text') el.textContent = String(v);
        else el.setAttribute(k, String(v));
    }
    for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false || child === '') continue;
        el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
}

const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(v)}%`);
const clamp = (v) => Math.max(0, Math.min(100, Number(v) || 0));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function fail(message) {
    const report = document.getElementById('report');
    report.replaceChildren(h('p', { id: 'error', text: message }));
    document.body.dataset.error = message;
    document.body.dataset.ready = 'error';
}

// A bar from 0 to 100%, with optional dashed reference lines ({ at, label })
function meter(value, { thin = false, refs = [] } = {}) {
    return h('div', { class: thin ? 'meter thin' : 'meter' },
        h('div', { class: 'meter-fill', style: { width: `${clamp(value)}%` } }),
        refs.filter(r => r && r.at !== null && r.at !== undefined).map(r => [
            h('div', { class: 'ref-line', style: { left: `${clamp(r.at)}%` } }),
            r.label ? h('div', { class: 'ref-label', style: { left: `${clamp(r.at)}%` }, text: r.label }) : null
        ])
    );
}

// The grade (O, A+ ... D) for a grade key, and its description
function gradeOf(r, key) {
    return r.bands.find(b => b.key === key) || null;
}

function gradeChip(r, key) {
    const g = gradeOf(r, key);
    return g ? h('span', { class: `grade-chip grade-${key}`, title: g.name, text: g.grade }) : null;
}

const points = (v) => (v === null || v === undefined ? '–' : `${Math.round(v)}`);

// ---------- Page 1: overview ----------

function header(r) {
    const meta = [
        r.school.district,
        r.test.name,
        gradesLabel(r),
        r.report_date
    ].filter(Boolean).join('   ·   ');
    return h('header', { class: 'report-head' },
        h('img', { class: 'logo', src: 'nsf-logo.png', alt: 'NorthSouth Foundation' }),
        h('div', { class: 'head-text' },
            h('div', { class: 'eyebrow', text: 'School report card' }),
            h('h1', { text: r.school.name }),
            h('div', { class: 'meta', text: meta })
        )
    );
}

// "Grade 7", or "Grades 6, 7 and 8" for a report with several grades
function gradesLabel(r) {
    const grades = r.sections ? r.sections.map(x => x.grade) : [];
    if (grades.length > 1) return `Grades ${grades.slice(0, -1).join(', ')} and ${grades[grades.length - 1]}`;
    return r.test.class_name ? `Grade ${r.test.class_name}` : '';
}

function runningHead(r, title) {
    return h('div', { class: 'running-head' },
        h('strong', { text: title }),
        h('span', { text: [r.school.name, r.test.name, r.grade ? `Grade ${r.grade}` : ''].filter(Boolean).join(' · ') })
    );
}

function tiles(r) {
    const o = r.overall;
    const p = r.participation;
    const b = r.benchmark;
    const list = [];

    const g = gradeOf(r, o.band);
    let averageNote = g ? `Grade ${g.grade} · ${g.name}` : '';
    if (b && o.mean !== null) {
        const diff = Math.round(o.mean - b.mean);
        averageNote = diff > 0 ? `${diff} point${diff === 1 ? '' : 's'} above the NSF average`
            : diff === 0 ? 'Same as the NSF average'
                : `NSF average: ${pct(b.mean)}`;
    }
    list.push({ label: r.scope === 'grade' ? `Grade ${r.grade} average` : 'School average', value: pct(o.mean), note: averageNote, hero: true });
    list.push({ label: 'Typical student (median)', value: pct(o.median), note: 'Half the students scored this or more' });
    if (o.sd !== null && o.sd !== undefined) {
        list.push({ label: 'Spread (SD)', value: `${points(o.sd)} pts`, note: 'How far a typical score is from the average' });
    }
    list.push({
        label: 'Students assessed',
        value: String(p.assessed),
        note: p.absent ? `of ${p.listed} on the list; ${p.absent} absent` : 'Every student on the list'
    });
    if (b) {
        list.push({ label: 'NSF average for this test', value: pct(b.mean), note: `Average of ${b.schools} schools` });
    } else {
        const good = o.bands.filter(x => x.min >= 50).reduce((n, x) => n + x.count, 0);
        list.push({ label: 'Grade B or above', value: String(good), note: o.assessed ? `${pct((good / o.assessed) * 100)} of the students (50% or more)` : '' });
    }

    return h('div', { class: 'tiles', style: { gridTemplateColumns: `repeat(${list.length}, 1fr)` } }, list.map(t =>
        h('div', { class: t.hero ? 'tile hero' : 'tile' },
            h('div', { class: 'tile-label', text: t.label }),
            h('div', { class: 'tile-value', text: t.value }),
            t.note ? h('div', { class: 'tile-note', text: t.note }) : null
        )
    ));
}

function findingsSection(r) {
    if (!r.findings.length) return null;
    return h('section', { class: 'keep' },
        h('h2', { text: 'What the results show' }),
        h('ul', { class: 'findings' }, r.findings.map(text => h('li', { text })))
    );
}

function gradesSection(r) {
    const o = r.overall;
    if (!o.assessed) return null;
    const grades = o.bands.slice().reverse(); // O first, as on the grading scale
    const most = Math.max(1, ...grades.map(b => b.count));
    return h('section', { class: 'keep' },
        h('h2', { text: 'Grades' }),
        h('p', { class: 'section-intro', text: 'Number of students with each overall grade.' }),
        h('div', { class: 'grade-chart', role: 'img', 'aria-label': grades.map(b => `${b.grade}: ${plural(b.count, 'student', 'students')}`).join(', ') },
            grades.map(b => h('div', { class: 'grade-col' },
                h('div', { class: 'grade-count', text: String(b.count) }),
                h('div', { class: 'grade-plot' },
                    h('div', { class: `grade-bar grade-${b.key}`, style: { height: b.count ? `${Math.max(3, (b.count / most) * 100)}%` : '0' } })
                ),
                h('div', { class: 'grade-letter', text: b.grade }),
                h('div', { class: 'grade-range', text: b.range.replace(' to ', '–') }),
                h('div', { class: 'grade-name', text: b.name })
            ))
        )
    );
}

function subjectsSection(r) {
    const subjects = r.subjects.filter(s => s.mean !== null);
    if (!subjects.length) return null;
    const percentScale = r.as_percent;
    const intro = r.mode === 'key'
        ? `Average score in each subject${r.benchmark ? '. The dashed line is the NSF average for the same subject' : ''}. Under each bar: the question most students got right, and the one to work on.`
        : 'Average score in each subject.';

    const rows = subjects.map(s => h('div', { class: 'keep' },
        h('div', { class: 'subject-row' },
            h('div', { class: 'subject-name' }, s.name,
                h('small', { text: [s.questions ? `${s.questions} questions` : '', s.sd !== null && s.sd !== undefined ? `SD ${points(s.sd)} pts` : ''].filter(Boolean).join(' · ') })),
            percentScale
                ? meter(s.mean, { refs: [s.benchmark !== null ? { at: s.benchmark, label: `NSF ${pct(s.benchmark)}` } : null] })
                : h('div'),
            h('div', { class: 'subject-value' }, percentScale ? pct(s.mean) : String(Math.round(s.mean * 10) / 10),
                percentScale && s.band ? h('small', { text: `Grade ${gradeOf(r, s.band).grade}` }) : null)
        ),
        s.best || s.weakest ? h('div', { class: 'subject-row' },
            h('div'),
            h('div', { class: 'subject-notes', style: { gridColumn: '2 / 4' } },
                s.best ? h('span', {}, 'Best: ', h('b', { text: `${s.best.code} ${s.best.skill || ''}`.trim() }), ` (${pct(s.best.pct_correct)} correct)`) : null,
                s.weakest ? h('span', {}, 'Work on: ', h('b', { text: `${s.weakest.code} ${s.weakest.skill || ''}`.trim() }), ` (${pct(s.weakest.pct_correct)})`) : null
            )
        ) : null
    ));

    return h('section', {},
        h('h2', { text: 'Subjects' }),
        h('p', { class: 'section-intro', text: intro }),
        h('div', { class: 'subject-rows', style: { marginTop: r.benchmark ? '18px' : '8px' } }, rows),
        percentScale ? h('div', { class: 'axis', style: { marginTop: '8px' } },
            h('div'),
            h('div', { class: 'axis-ticks' }, ['0%', '25%', '50%', '75%', '100%'].map(t => h('span', { text: t }))),
            h('div')
        ) : null
    );
}

// ---------- Classes and sections ----------

function classesSection(r) {
    if (r.classes.length < 2) return null;
    const subjects = r.subjects.map(s => s.name);
    return h('section', { class: 'keep' },
        h('h2', { text: 'Classes and sections' }),
        h('p', { class: 'section-intro', text: 'Average score of each class or section (absent students left out).' }),
        h('table', {},
            h('thead', {}, h('tr', {},
                h('th', { text: 'Class' }),
                h('th', { class: 'num', text: 'Students' }),
                subjects.map(s => h('th', { class: 'num', text: s })),
                h('th', { class: 'num', text: 'Overall' })
            )),
            h('tbody', {}, r.classes.map(c => h('tr', {},
                h('td', {}, h('b', { text: c.name }), c.name === r.top_class ? h('span', { class: 'tag strength', style: { marginLeft: '6px' }, text: 'Highest' }) : null),
                h('td', { class: 'num', text: String(c.students) }),
                subjects.map(s => h('td', { class: 'num', text: pct(c.subjects[s]) })),
                h('td', { class: 'num' }, h('b', { text: pct(c.mean) }))
            )))
        )
    );
}

// ---------- The separate guide: "How to read your report card" ----------
// The report card itself only shows results. Every explanation lives in this guide, which is
// made from the same data (so the grade scale, guessing level and NSF average match the report)
// and emailed as a second PDF.

function guideSection(title, ...children) {
    return h('section', { class: 'guide-section keep' }, h('h2', { text: title }), children);
}

function terms(list) {
    return h('dl', { class: 'terms' }, list.filter(Boolean).map(([term, text]) => [
        h('dt', { text: term }),
        h('dd', { text })
    ]));
}

function renderGuide(r) {
    const report = document.getElementById('report');
    document.title = `How to read your report card - ${r.school.name}`;
    const keyMode = r.mode === 'key';
    const o = r.overall;

    report.appendChild(h('header', { class: 'report-head' },
        h('img', { class: 'logo', src: 'nsf-logo.png', alt: 'NorthSouth Foundation' }),
        h('div', { class: 'head-text' },
            h('div', { class: 'eyebrow', text: 'Guide' }),
            h('h1', { text: 'How to read your report card' }),
            h('div', { class: 'meta', text: [r.school.name, r.test.name].filter(Boolean).join('   ·   ') })
        )
    ));
    report.appendChild(h('p', { class: 'guide-lead', text: 'This guide explains each part of the school report card that came with it. Keep it beside the report card while you read it.' }));

    // 1. Where things are
    const several = !!(r.sections && r.sections.length > 1);
    const pages = [
        ['Page 1', 'Overview', several ? 'The whole school: the average, the grades, and each grade at a glance.' : 'How the school did as a whole: the average, the grades, and each subject.'],
        several ? ['Then', 'A section per grade', 'Each grade sat its own paper, so each grade has the pages below for its own results.'] : null,
        keyMode ? ['', 'Focus areas', 'For each subject, the learning outcomes to work on (Areas for development) and the ones students have achieved well.'] : null,
        ['', 'Students needing attention', keyMode ? 'Students with grade C or D, with the learning outcomes each of them should work on first.' : 'Students with grade C or D.'],
        keyMode ? ['', 'Question by question', 'Every question in the test, with how many students answered it correctly.'] : null,
        ['', 'Student results', 'Each student\'s score and grade in every subject.']
    ].filter(Boolean);
    report.appendChild(guideSection('What is in the report card',
        h('table', { class: 'guide-table' },
            h('tbody', {}, pages.map(([where, part, what]) => h('tr', {},
                h('td', { class: 'guide-where', text: where }),
                h('td', {}, h('b', { text: part })),
                h('td', { text: what })
            )))
        )
    ));

    // 2. The numbers on page 1
    const example = o.mean !== null && o.sd !== null && o.sd !== undefined
        ? `For example, your school's average is ${pct(o.mean)} and the spread is ${points(o.sd)} points, so most students scored between ${pct(Math.max(0, o.mean - o.sd))} and ${pct(Math.min(100, o.mean + o.sd))}.`
        : 'For example, with an average of 50% and a spread of 10 points, most students scored between 40% and 60%.';
    report.appendChild(guideSection('The numbers on page 1',
        terms([
            ['School average', 'All the students\' scores added up and divided by the number of students who took the test.'],
            ['Typical student (median)', 'The middle score: half the students scored this or more. When a few students score very low, the median shows the typical student better than the average.'],
            ['Spread (SD)', `The standard deviation: how far a typical student's score is from the average, in percentage points. ${example} A small spread (10 points or less) means the students are at a similar level. A large spread (20 points or more) means some are far ahead and others far behind, so teaching at more than one level helps.`],
            ['Students assessed', 'Students who took the test. A student whose answer sheet is completely empty is counted as absent and left out of every average, rather than counted as 0.'],
            r.benchmark
                ? ['NSF average', `The average of the ${r.benchmark.schools} schools whose results for this test have been approved, your school included. Each school counts once. Schools are not ranked.`]
                : ['Grade B or above', 'How many students scored 50% or more overall.'],
            ['What the results show', 'A few sentences that point out the most important things in the numbers.']
        ])
    ));

    // 3. Grades
    report.appendChild(guideSection('Grades',
        h('p', { class: 'guide-text', text: 'Every student gets a grade for each subject and overall, and so do the school and each subject. A grade is a score range: it describes the score and is not a pass or fail.' }),
        h('table', { class: 'guide-table grade-table' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Grade' }), h('th', { text: 'Score' }), h('th', { text: 'Meaning' }))),
            h('tbody', {}, r.bands.slice().reverse().map(b => h('tr', {},
                h('td', {}, h('span', { class: `grade-chip grade-${b.key}`, text: b.grade })),
                h('td', { class: 'num-left', text: b.range }),
                h('td', { text: b.name })
            )))
        ),
        h('p', { class: 'guide-text muted', text: 'The grade goes with the whole-number score printed on the report card, so a score shown as 91% is always an O and 90% is always an A+.' })
    ));

    // 4. Learning outcomes and questions
    if (keyMode) {
        report.appendChild(guideSection('Learning outcomes and focus areas',
            terms([
                ['Learning outcome', 'What a question tests, such as "Division of decimal numbers". Several questions can test the same learning outcome; the report adds up their answers.'],
                ['% correct', 'The share of right answers given by the students who took the test: for one question, or over all the questions of a learning outcome.'],
                ['Areas for development', 'In each subject, the learning outcomes with the fewest right answers, weakest first. These are the topics to teach again first.'],
                ['Achieved well', 'The learning outcomes most students answered correctly (50% or more, and clearly above guessing).'],
                ['Guessing level', `With ${r.options || 4} options to choose from, a student who guesses gets about ${r.chance_level}% right. On the question-by-question pages this is the dashed line. A result near or below it was not really learnt yet.`],
                ['Many chose ...', 'When many students chose the same wrong option, more than guessing would explain, they probably share a misunderstanding. Start by finding out why they chose it.'],
                ['Best and Work on', 'Under each subject on the overview: the question the most students got right, and the one the fewest got right.']
            ])
        ));
    }

    // 5. Students
    report.appendChild(guideSection('Students needing attention and student results',
        terms([
            ['Students needing attention', `Students with grade C or D (below 40%), overall and in each subject.${keyMode ? ' "Focus on" lists up to three learning outcomes each student got wrong, the ones they got most wrong first; among those, the ones most classmates got right come first, as they are usually the quickest to fix.' : ''}`],
            ['Student results', 'One row per student, by roll number. Each subject shows the student\'s score with the grade beside it in small letters; the last two columns show the overall score and grade.']
        ])
    ));

    // 6. Using it
    report.appendChild(guideSection('Using the report card',
        h('ol', { class: 'guide-steps' },
            h('li', { text: 'Share the overview and the focus areas with the subject teachers.' }),
            h('li', { text: keyMode ? 'Plan revision from the Areas for development, starting with outcomes where many students chose the same wrong answer.' : 'Plan revision for the subject with the lowest average first.' }),
            h('li', { text: 'Give the teachers the list of students needing attention, with each student\'s focus topics, for extra support.' })
        )
    ));

    report.appendChild(h('p', { class: 'sign-off', text: `Prepared by NorthSouth Foundation on ${r.report_date}. Questions about the report card? Reply to the email it came with.` }));
}

// ---------- Skill by skill ----------

function skillsPages(r) {
    if (r.mode !== 'key' || !r.questions.length) return null;
    const blocks = r.subjects.map(s => {
        const qs = r.questions.filter(q => q.subject === s.name);
        const showOutcome = qs.some(q => q.skill);
        return h('div', { class: 'subject-block keep' },
            h('h3', {}, s.name, h('span', { text: `${qs.length} questions · average ${pct(s.mean)}` })),
            h('table', { class: 'compact' },
                h('thead', {}, h('tr', {},
                    h('th', { text: 'Q' }),
                    showOutcome ? h('th', { text: 'Learning outcome' }) : null,
                    h('th', { class: 'cell-meter', text: 'Students who answered correctly' }),
                    h('th', { class: 'num', text: '%' }),
                    h('th', { class: 'cell-note', text: 'Note' })
                )),
                h('tbody', {}, qs.map(q => h('tr', {},
                    h('td', {}, h('span', { class: 'code', text: q.code })),
                    showOutcome ? h('td', { text: q.skill || '' }) : null,
                    h('td', { class: 'cell-meter' }, meter(q.pct_correct, { thin: true, refs: [{ at: r.chance_level }] })),
                    h('td', { class: 'num' }, h('b', { text: pct(q.pct_correct) })),
                    h('td', { class: 'cell-note' },
                        q.tag === 'strength' ? h('span', { class: 'tag strength', text: 'Strength' }) : null,
                        q.tag === 'focus' ? h('span', { class: 'tag focus', text: 'Focus' }) : null,
                        q.misunderstood
                            ? h('span', { class: 'muted', text: `Many chose ${q.top_wrong.option} (${pct(q.top_wrong.pct)})` })
                            : null
                    )
                )))
            )
        );
    });
    return h('div', { class: 'page-break' },
        runningHead(r, 'Question by question'),
        h('p', { class: 'section-intro', style: { marginTop: '8px' }, text: `Share of students who answered each question correctly. Dashed line: guessing level (${r.chance_level}%).` }),
        blocks
    );
}

// ---------- Student list ----------

function studentsPage(r) {
    const subjects = r.subjects.map(s => s.name);
    const percentScale = r.as_percent;
    const value = (v) => (v === null || v === undefined ? '–' : percentScale ? pct(v) : String(v));
    // OMR sheets often have only a student ID: leave out columns nobody has a value for
    const showName = r.students.some(s => s.name);
    const showClass = r.students.some(s => s.class);
    return h('div', { class: 'page-break' },
        runningHead(r, 'Student results'),
        h('p', { class: 'section-intro', style: { marginTop: '8px' }, text: `${plural(r.participation.listed, 'student', 'students')}, by ${showClass ? 'class and ' : ''}roll number.` }),
        h('table', { class: 'compact' },
            h('thead', {}, h('tr', {},
                h('th', { text: 'Roll no.' }),
                showName ? h('th', { text: 'Name' }) : null,
                showClass ? h('th', { text: 'Class' }) : null,
                subjects.map(s => h('th', { class: 'num', text: s })),
                h('th', { class: 'num', text: 'Overall' }),
                h('th', { text: 'Grade' })
            )),
            h('tbody', {}, r.students.map(s => h('tr', {},
                h('td', { text: s.roll }),
                showName ? h('td', { text: s.name }) : null,
                showClass ? h('td', { text: s.class }) : null,
                s.absent
                    ? h('td', { class: 'absent', colspan: subjects.length + 2, text: 'Absent (answer sheet empty)' })
                    : [
                        subjects.map(x => h('td', { class: 'num' }, value(s.subjects[x]), s.grades && s.grades[x] ? h('span', { class: 'sub-grade', text: gradeOf(r, s.grades[x]).grade }) : null)),
                        h('td', { class: 'num' }, h('b', { text: value(s.overall) }))
                    ],
                h('td', {}, s.band ? h('span', { class: 'band-cell' }, gradeChip(r, s.band), gradeOf(r, s.band).name) : null)
            )))
        )
    );
}

// ---------- Focus areas: learning outcomes per subject ----------

function outcomeItem(r, o, kind) {
    const note = kind === 'aod' && o.misunderstood
        ? `Many chose ${o.misunderstood.option} (${pct(o.misunderstood.pct)}); the answer is ${o.misunderstood.correct}`
        : (o.questions.length > 1 ? `Questions ${o.questions.join(', ')}` : (o.named ? `Question ${o.questions[0]}` : ''));
    return h('li', { class: 'lo-item' },
        h('div', { class: 'lo-head' },
            h('span', { class: 'lo-name', text: o.name }),
            h('span', { class: 'lo-value', text: pct(o.pct_correct) })
        ),
        meter(o.pct_correct, { thin: true }),
        note ? h('div', { class: 'skill-hint', text: note }) : null
    );
}

function focusAreasSection(r) {
    if (r.mode !== 'key') return null;
    const subjects = r.subjects.filter(s => s.aod && s.aod.length);
    if (!subjects.length) return null;
    return h('section', {},
        h('h2', { text: 'Focus areas' }),
        h('p', { class: 'section-intro', text: 'Learning outcomes in each subject, with the share of right answers.' }),
        h('div', { class: 'focus-grid', style: { gridTemplateColumns: `repeat(${Math.min(3, subjects.length)}, 1fr)` } },
            subjects.map(s => h('div', { class: 'focus-card keep' },
                h('div', { class: 'focus-card-head' },
                    h('h3', { text: s.name }),
                    h('span', { class: 'muted', text: `${pct(s.mean)}${s.band ? ` · Grade ${gradeOf(r, s.band).grade}` : ''}` })
                ),
                h('div', { class: 'focus-label aod', text: 'Areas for development' }),
                h('ul', { class: 'lo-list' }, s.aod.map(o => outcomeItem(r, o, 'aod'))),
                s.achieved.length ? [
                    h('div', { class: 'focus-label achieved', text: 'Achieved well' }),
                    h('ul', { class: 'lo-list' }, s.achieved.map(o => outcomeItem(r, o, 'achieved')))
                ] : null
            ))
        )
    );
}

// ---------- Students needing attention (grade C and D) ----------

function attentionTable(r, rows, { subject }) {
    const showName = rows.some(x => x.name);
    const showClass = rows.some(x => x.class) && new Set(rows.map(x => x.class)).size > 1;
    return h('table', { class: 'compact attention-table' },
        h('thead', {}, h('tr', {},
            h('th', { text: 'Roll no.' }),
            showName ? h('th', { text: 'Name' }) : null,
            showClass ? h('th', { text: 'Class' }) : null,
            h('th', { class: 'num', text: '%' }),
            h('th', { text: 'Grade' }),
            h('th', { text: subject ? 'Focus on' : 'Subjects with grade C or D' })
        )),
        h('tbody', {}, rows.map(x => h('tr', {},
            h('td', { text: x.roll }),
            showName ? h('td', { text: x.name }) : null,
            showClass ? h('td', { text: x.class }) : null,
            h('td', { class: 'num', text: pct(subject ? x.score : x.overall) }),
            h('td', {}, gradeChip(r, x.band)),
            h('td', { class: 'focus-topics', text: subject ? x.focus.join('; ') : x.subjects.join(', ') })
        )))
    );
}

function attentionPage(r) {
    const a = r.attention;
    if (!a) return null;
    const any = a.overall.length || a.subjects.some(x => x.students.length);
    const blocks = [];
    if (a.overall.length) {
        blocks.push(h('div', { class: 'subject-block keep' },
            h('h3', {}, 'Overall', h('span', { text: plural(a.overall.length, 'student', 'students') })),
            attentionTable(r, a.overall, { subject: false })));
    }
    for (const s of a.subjects.filter(x => x.students.length)) {
        blocks.push(h('div', { class: 'subject-block' },
            h('h3', {}, s.name, h('span', { text: plural(s.students.length, 'student', 'students') })),
            attentionTable(r, s.students, { subject: true })));
    }
    return h('div', { class: 'page-break' },
        runningHead(r, 'Students needing attention'),
        h('p', { class: 'section-intro', style: { marginTop: '8px' }, text: any
            ? (r.mode === 'key' ? 'Students with grade C or D (below 40%). "Focus on" lists the learning outcomes each student should work on first.' : 'Students with grade C or D (below 40%).')
            : 'No student has grade C or D (below 40%) overall or in any subject.' }),
        blocks
    );
}

// ---------- Several grades: the school at a glance ----------

function gradesGlance(r) {
    const subjects = r.subjects.map(s => s.name);
    return h('section', { class: 'keep' },
        h('h2', { text: 'Grades at a glance' }),
        h('p', { class: 'section-intro', text: 'Average score of each grade. Each grade sat its own paper.' }),
        h('table', {},
            h('thead', {}, h('tr', {},
                h('th', { text: 'Grade' }),
                h('th', { class: 'num', text: 'Students' }),
                subjects.map(s => h('th', { class: 'num', text: s })),
                h('th', { class: 'num', text: 'Overall' }),
                h('th', { text: '' })
            )),
            h('tbody', {}, r.sections.map(sec => h('tr', {},
                h('td', {}, h('b', { text: `Grade ${sec.grade}` })),
                h('td', { class: 'num', text: String(sec.participation.assessed) }),
                subjects.map(name => {
                    const sub = sec.subjects.find(x => x.name === name);
                    return h('td', { class: 'num', text: sub ? pct(sub.mean) : '–' });
                }),
                h('td', { class: 'num' }, h('b', { text: pct(sec.overall.mean) })),
                h('td', {}, sec.overall.band ? gradeChip(r, sec.overall.band) : null)
            )))
        )
    );
}

// ---------- The whole report ----------

const signOff = (r) => h('p', { class: 'sign-off', text: `Prepared by NorthSouth Foundation on ${r.report_date}. What each number means is explained in the separate guide, "How to read your report card".` });

// The pages for one paper (the whole upload, or one grade). first: page 1 is already open.
function paperPages(r, report) {
    const focus = h('div', { class: 'page-break' }, runningHead(r, 'Focus areas'));
    [focusAreasSection(r), classesSection(r)].forEach(s => s && focus.appendChild(s));
    if (focus.children.length > 1) report.appendChild(focus);
    const attention = attentionPage(r);
    if (attention) report.appendChild(attention);
    const skills = skillsPages(r);
    if (skills) report.appendChild(skills);
    report.appendChild(studentsPage(r));
}

function render(r) {
    const report = document.getElementById('report');
    document.title = `${r.school.name} - school report card`;

    // Page 1: the school
    report.appendChild(header(r));
    report.appendChild(tiles(r));

    if (!r.sections) {
        [findingsSection(r), gradesSection(r), subjectsSection(r)].forEach(s => s && report.appendChild(s));
        report.appendChild(signOff(r));
        paperPages(r, report);
        return;
    }

    // Several grades: the school first, then a section per grade
    [findingsSection(r), gradesSection(r), gradesGlance(r)].forEach(s => s && report.appendChild(s));
    report.appendChild(signOff(r));
    for (const sec of r.sections) {
        const first = h('div', { class: 'page-break' },
            h('div', { class: 'grade-head' },
                h('h2', { text: `Grade ${sec.grade}` }),
                h('span', { class: 'muted', text: [r.school.name, r.test.name].filter(Boolean).join(' · ') })
            ),
            tiles(sec));
        [findingsSection(sec), gradesSection(sec), subjectsSection(sec)].forEach(s => s && first.appendChild(s));
        report.appendChild(first);
        paperPages(sec, report);
    }
}

async function renderReport() {
    try {
        const params = new URLSearchParams(window.location.search);
        const uploadId = params.get('id');
        if (!uploadId || !/^\d+$/.test(uploadId)) {
            fail('No valid upload ID provided');
            return;
        }

        // The PDF generator supplies an Authorization header for this request.
        const res = await fetch(`/api/report-data/${uploadId}`);
        const data = await res.json();
        if (!res.ok || !data.success) {
            fail(`Error: ${data.error || res.statusText}`);
            return;
        }

        if (params.get('view') === 'guide') renderGuide(data.report);
        else render(data.report);
        // Wait for the logo so it is in the PDF
        await Promise.all([...document.images].map(img => img.complete ? null : new Promise(done => { img.onload = img.onerror = done; })));
        document.body.dataset.ready = 'true';
    } catch (err) {
        console.error('Render error:', err);
        fail(`Error rendering report: ${err.message}`);
    }
}

renderReport();
