// The school report card emailed to principals (and its guide, with ?view=guide). The numbers come
// from /api/report-data/:id, worked out in report-stats.js; the longer "Detailed report for
// teachers" (report.js) shows the same numbers question by question.
// It is drawn so that gaps and differences stand out: page 1 for the principal (key numbers,
// takeaways, actions, since the last test), then a page per subject to hand to each teacher.
//
// Views (?view=...), for a test with several grades:
//   (none)                 every grade in one card (download "All grades")
//   summary                page 1 only: the school summary emailed to the principal
//   grade&grade=7          one grade's report card, emailed with the summary
//   subject&subject=Math   a subject teacher's pack: that subject's page for every grade
//   guide                  "How to read your report card"
//
// One colour rule for the whole card: every score is coloured by its level, and the level's
// name or the score is always printed next to the colour, so it reads in black and white too.
//   Needs support  below 40%  (grades C, D)     red
//   Developing     40 to 59%  (grades C+, B)    amber
//   On track       60 to 79%  (grades B+, A)    blue
//   Strong         80% +      (grades A+, O)    green
//
// All values come from uploaded Excel files, so they are only ever inserted as text
// (textContent / text nodes), never as HTML. Never use innerHTML with report data here.
// When done, sets <body data-ready="true">, or data-ready="error" with data-error.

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

const has = (v) => v !== null && v !== undefined && !Number.isNaN(v);
const pct = (v) => (has(v) ? `${Math.round(v)}%` : '–');
const clamp = (v) => Math.max(0, Math.min(100, Number(v) || 0));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

function fail(message) {
    document.getElementById('report').replaceChildren(h('p', { id: 'error', text: message }));
    document.body.dataset.error = message;
    document.body.dataset.ready = 'error';
}

// ---------- Levels ----------

const LEVELS = [
    { key: 'support', name: 'Needs support', range: 'below 40%', grades: 'C, D', min: 0, bands: ['d', 'c'] },
    { key: 'developing', name: 'Developing', range: '40 to 59%', grades: 'C+, B', min: 40, bands: ['c_plus', 'b'] },
    { key: 'ontrack', name: 'On track', range: '60 to 79%', grades: 'B+, A', min: 60, bands: ['b_plus', 'a'] },
    { key: 'strong', name: 'Strong', range: '80% and above', grades: 'A+, O', min: 80, bands: ['a_plus', 'o'] }
];

// The level of a score, on the whole-number % that is printed (as grades are)
function levelOf(v) {
    if (!has(v)) return null;
    const n = Math.round(v);
    return LEVELS.reduce((found, l) => (n >= l.min ? l : found), LEVELS[0]);
}

// The grade letter (O, A+ ... D) of a score
function gradeOf(r, v) {
    if (!has(v)) return '';
    const n = Math.round(v);
    const band = r.bands.reduce((found, b) => (n >= b.min ? b : found), r.bands[0]);
    return band ? band.grade : '';
}

const fillClass = (r, v) => (r.as_percent && levelOf(v) ? `fill-${levelOf(v).key}` : 'fill-none');

function pill(level) {
    return level ? h('span', { class: `pill ${level.key}` }, h('span', { class: `dot bg-${level.key}` }), level.name) : null;
}

// "+6" / "−4" points between two scores, from the whole numbers that are printed
function gapOf(a, b) {
    const d = Math.round(a) - Math.round(b);
    if (d > 0) return { text: `▲ +${d}`, cls: 'up' };
    if (d < 0) return { text: `▼ −${-d}`, cls: 'down' };
    return { text: '= 0', cls: 'same' };
}

// "+6", "−4" or "0" points
const signed = (d) => (d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '0');

// ---------- Header ----------

function gradesLabel(r) {
    const grades = r.sections ? r.sections.map(x => x.grade) : [];
    if (grades.length > 1) return `Grades ${list(grades)}`;
    return r.test.class_name ? `Grade ${r.test.class_name}` : '';
}

function header(r, eyebrow = 'School report card') {
    return h('header', { class: 'head' },
        h('img', { class: 'logo', src: 'nsf-logo.png', alt: 'NorthSouth Foundation' }),
        h('div', { class: 'head-text' },
            h('div', { class: 'eyebrow', text: eyebrow }),
            h('h1', { text: r.school.name }),
            h('div', { class: 'meta', text: [r.school.district, r.test.name, gradesLabel(r), r.report_date].filter(Boolean).join('   ·   ') })
        )
    );
}

function running(r, title) {
    return h('div', { class: 'running' },
        h('strong', { text: title }),
        h('span', { text: [r.school.name, r.test.name, r.grade ? `Grade ${r.grade}` : ''].filter(Boolean).join(' · ') })
    );
}

function sectionHead(title, note) {
    return h('div', { class: 'section-head' }, h('h2', { text: title }), note ? h('span', { class: 'section-note', text: note }) : null);
}

// ---------- Key numbers ----------

function levelCounts(r) {
    const o = r.overall;
    return LEVELS.map(l => {
        const count = o.bands.filter(b => l.bands.includes(b.key)).reduce((n, b) => n + b.count, 0);
        return { ...l, count, share: o.assessed ? (count / o.assessed) * 100 : 0 };
    });
}

function kpi(label, value, { extra = null, note = '', cls = '' } = {}) {
    return h('div', { class: `kpi ${cls}`.trim() },
        h('div', { class: 'kpi-label', text: label }),
        h('div', { class: 'kpi-value' }, value, extra),
        note ? h('div', { class: 'kpi-note', text: note }) : null
    );
}

// Subjects with an average, strongest first
const rankedSubjects = (r) => r.subjects.filter(s => has(s.mean)).sort((a, b) => b.mean - a.mean);

// "Last test 41%, now up 6 points" for the average card
function lastTestNote(r) {
    const before = previousFor(r);
    if (!before || !has(before.mean) || !has(r.overall.mean)) return '';
    const d = Math.round(r.overall.mean) - Math.round(before.mean);
    return `Last test ${pct(before.mean)}: ${d > 0 ? `up ${d}` : d < 0 ? `down ${-d}` : 'no change'}${d ? ` point${Math.abs(d) === 1 ? '' : 's'}` : ''}`;
}

function kpis(r) {
    const o = r.overall;
    const p = r.participation;
    const cards = [];
    const level = r.as_percent ? levelOf(o.mean) : null;

    cards.push(h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label', text: r.scope === 'grade' ? `Grade ${r.grade} average` : 'School average' }),
        h('div', { class: 'kpi-value' }, pct(o.mean), pill(level)),
        h('div', { class: 'kpi-note', text: lastTestNote(r) || (has(o.median) ? `Half the students scored ${pct(o.median)} or more` : '') })
    ));

    const b = r.benchmark;
    if (b && has(o.mean)) {
        const g = gapOf(o.mean, b.mean);
        cards.push(h('div', { class: 'kpi' },
            h('div', { class: 'kpi-label', text: 'Against the NSF average' }),
            h('div', { class: `kpi-value ${g.cls === 'same' ? '' : g.cls}`, text: g.cls === 'same' ? 'Same' : `${g.text} pts` }),
            h('div', { class: 'kpi-note', text: `NSF average ${pct(b.mean)}, from ${b.schools} schools` })
        ));
    } else {
        const ranked = rankedSubjects(r);
        if (ranked.length > 1) {
            const top = ranked[0], low = ranked[ranked.length - 1];
            cards.push(h('div', { class: 'kpi' },
                h('div', { class: 'kpi-label', text: 'Gap between subjects' }),
                h('div', { class: 'kpi-value', text: `${Math.round(top.mean) - Math.round(low.mean)} pts` }),
                h('div', { class: 'kpi-note', text: `${top.name} ${pct(top.mean)} · ${low.name} ${pct(low.mean)}` })
            ));
        }
    }

    cards.push(h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label', text: 'Students assessed' }),
        h('div', { class: 'kpi-value', text: String(p.assessed) }),
        h('div', { class: 'kpi-note', text: p.absent ? `of ${p.listed} on the list; ${p.absent} absent` : 'Every student on the list' })
    ));

    if (r.as_percent && o.assessed) {
        const support = levelCounts(r)[0];
        cards.push(h('div', { class: support.count ? 'kpi alert' : 'kpi' },
            h('div', { class: 'kpi-label', text: 'Students needing support' }),
            h('div', { class: 'kpi-value', text: String(support.count) }),
            h('div', { class: 'kpi-note', text: `${pct(support.share)} of students scored below 40%` })
        ));
    }
    return h('div', { class: 'kpis', style: { gridTemplateColumns: `repeat(${cards.length}, 1fr)` } }, cards);
}

// ---------- Takeaways: the gaps, in a few short lines ----------

function takeaways(r) {
    const out = []; // [kind, text]: kind is good, gap or info
    const ranked = rankedSubjects(r);

    const before = previousFor(r);
    if (before && has(before.mean) && has(r.overall.mean)) {
        const d = Math.round(r.overall.mean) - Math.round(before.mean);
        const words = d > 0 ? `up ${d} point${d === 1 ? '' : 's'}` : d < 0 ? `down ${-d} point${d === -1 ? '' : 's'}` : 'unchanged';
        let text = `Since ${r.previous.test}: the average is ${words} (${pct(before.mean)} → ${pct(r.overall.mean)})`;
        if (has(before.nsf) && r.benchmark) {
            const then = Math.round(before.mean) - Math.round(before.nsf);
            const now = Math.round(r.overall.mean) - Math.round(r.benchmark.mean);
            text += `; the gap to the NSF average went from ${signed(then)} to ${signed(now)} points`;
            const kind = now > then ? 'good' : now < then ? 'gap' : 'info';
            out.push([(kind === 'good' && d < 0) || (kind === 'gap' && d > 0) ? 'info' : kind, `${text}.`]);
        } else {
            out.push([d > 0 ? 'good' : d < 0 ? 'gap' : 'info', `${text}.`]);
        }
    }

    if (r.sections) {
        const grades = r.sections.filter(x => has(x.overall.mean)).sort((a, b) => b.overall.mean - a.overall.mean);
        if (grades.length > 1) {
            const top = grades[0], low = grades[grades.length - 1];
            const diff = Math.round(top.overall.mean) - Math.round(low.overall.mean);
            if (diff >= 5) out.push(['gap', `Grade ${low.grade} is lowest at ${pct(low.overall.mean)}, ${diff} points below grade ${top.grade} (${pct(top.overall.mean)}).`]);
            else out.push(['info', `The grades are close together: from ${pct(low.overall.mean)} to ${pct(top.overall.mean)}.`]);
        }
    }

    if (ranked.length > 1) {
        const top = ranked[0], low = ranked[ranked.length - 1];
        const diff = Math.round(top.mean) - Math.round(low.mean);
        if (diff >= 5) out.push(['gap', `${low.name} is the weakest subject (${pct(low.mean)}), ${diff} points behind ${top.name} (${pct(top.mean)}).`]);
        else out.push(['info', `The subjects are close together: from ${pct(low.mean)} to ${pct(top.mean)}.`]);
    }

    if (r.benchmark) {
        const above = r.subjects.filter(s => has(s.benchmark) && has(s.mean) && Math.round(s.mean) - Math.round(s.benchmark) >= 3);
        const below = r.subjects.filter(s => has(s.benchmark) && has(s.mean) && Math.round(s.mean) - Math.round(s.benchmark) <= -3);
        if (above.length) out.push(['good', `Above the NSF average in ${list(above.map(s => `${s.name} (+${Math.round(s.mean) - Math.round(s.benchmark)})`))}.`]);
        if (below.length) out.push(['gap', `Below the NSF average in ${list(below.map(s => `${s.name} (−${Math.round(s.benchmark) - Math.round(s.mean)})`))}.`]);
    }

    // The weakest learning outcome over all subjects
    const outcomes = r.subjects.flatMap(s => (s.outcomes || []).map(o => ({ ...o, subject: s.name })));
    if (outcomes.length > 1) {
        const low = outcomes.reduce((a, b) => (b.pct_correct < a.pct_correct ? b : a));
        const high = outcomes.reduce((a, b) => (b.pct_correct > a.pct_correct ? b : a));
        out.push(['gap', `Biggest learning gap: ${low.name} (${low.subject}), ${pct(low.pct_correct)} right.`]);
        if (high.pct_correct >= 60) out.push(['good', `Strongest: ${high.name} (${high.subject}), ${pct(high.pct_correct)} right.`]);
    }

    const classes = (r.classes || []).filter(c => has(c.mean)).sort((a, b) => b.mean - a.mean);
    if (classes.length > 1) {
        const top = classes[0], low = classes[classes.length - 1];
        const diff = Math.round(top.mean) - Math.round(low.mean);
        if (diff >= 5) out.push(['gap', `Class ${low.name} (${pct(low.mean)}) is ${diff} points behind ${top.name} (${pct(top.mean)}).`]);
    }

    if (has(r.overall.sd) && r.overall.sd >= 20) {
        out.push(['info', `Scores are widely spread (SD ${Math.round(r.overall.sd)} points): some students are far ahead and others far behind.`]);
    }

    if (!out.length) return null;
    out.splice(5);
    const marks = { good: '▲', gap: '▼', info: '●' };
    return h('section', { class: 'keep' },
        sectionHead('Key takeaways'),
        h('ul', { class: 'takeaways' }, out.map(([kind, text]) => h('li', {},
            h('span', { class: `mark ${kind}`, text: marks[kind] }),
            h('span', { text })
        )))
    );
}

// ---------- How the students are spread over the levels ----------

function spreadSection(r) {
    if (!r.as_percent || !r.overall.assessed) return null;
    const levels = levelCounts(r);
    return h('section', { class: 'keep' },
        sectionHead('Where the students are', `${plural(r.overall.assessed, 'student', 'students')}, by overall score`),
        h('div', { class: 'stack', role: 'img', 'aria-label': levels.map(l => `${l.name}: ${l.count}`).join(', ') },
            levels.filter(l => l.count).map(l => h('div', {
                class: `stack-seg bg-${l.key} ${l.key}`,
                style: { flex: `${l.count} 1 0` },
                text: l.share >= 6 ? `${pct(l.share)}` : ''
            }))
        ),
        legend(levels)
    );
}

// The four levels; with counts when given
function legend(levels) {
    return h('div', { class: 'legend' }, (levels || LEVELS).map(l => h('div', { class: 'legend-item' },
        h('span', { class: `dot bg-${l.key}` }),
        h('div', {},
            h('b', { text: l.count !== undefined ? `${l.name}: ${l.count}` : l.name }),
            h('span', { text: `${l.range} · grades ${l.grades}` })
        )
    )));
}

// ---------- Subjects: score bars with the gap to the NSF average ----------

function subjectsSection(r) {
    const subjects = r.subjects.filter(s => has(s.mean));
    if (!subjects.length || !r.as_percent) return null;
    const withNsf = subjects.some(s => has(s.benchmark));
    const gapHead = withNsf ? 'vs NSF' : 'vs average';
    const before = previousFor(r);
    const beforeOf = (s) => (before && before.subjects[s.name] && has(before.subjects[s.name].mean) ? before.subjects[s.name].mean : null);
    const withBefore = subjects.some(s => beforeOf(s) !== null);
    const columns = `118px 1fr 66px 74px${withBefore ? ' 74px' : ''}`;
    const rows = subjects.map(s => {
        const level = levelOf(s.mean);
        const ref = has(s.benchmark) ? s.benchmark : null;
        const g = ref !== null ? gapOf(s.mean, ref) : (has(r.overall.mean) ? gapOf(s.mean, r.overall.mean) : null);
        const was = beforeOf(s);
        const since = was !== null ? gapOf(s.mean, was) : null;
        return h('div', { class: 'bar-row keep', style: { gridTemplateColumns: columns } },
            h('div', { class: 'bar-name' }, s.name,
                s.questions ? h('small', { text: `${s.questions} questions` }) : null),
            h('div', { class: 'bar' },
                h('div', { class: `bar-fill bg-${level.key}`, style: { width: `${clamp(s.mean)}%` } }),
                [25, 50, 75].map(t => h('div', { class: 'bar-grid', style: { left: `${t}%` } })),
                ref !== null ? h('div', { class: 'bar-ref', style: { left: `${clamp(ref)}%` }, title: `NSF average ${pct(ref)}` }) : null
            ),
            h('div', { class: 'bar-value' }, pct(s.mean), h('small', { text: gradeOf(r, s.mean) })),
            g ? h('span', { class: `gap-chip ${g.cls}`, text: g.text }) : h('span'),
            withBefore ? (since ? h('span', { class: `gap-chip ${since.cls}`, title: `Last test ${pct(was)}`, text: since.text }) : h('span', { class: 'num muted', text: '–' })) : null
        );
    });
    return h('section', {},
        sectionHead('Subjects', [withNsf ? 'Bar: school average. Black line: NSF average.' : `${gapHead}: points above or below the overall average (${pct(r.overall.mean)}).`,
            withBefore ? `Since last: points up or down since ${r.previous.test}.` : ''].filter(Boolean).join(' ')),
        h('div', { class: 'bar-axis', style: { gridTemplateColumns: columns } }, h('span'), h('span'), h('span'), h('span', { class: 'num', style: { fontWeight: 700 }, text: gapHead }),
            withBefore ? h('span', { class: 'num', style: { fontWeight: 700 }, text: 'Since last' }) : null),
        h('div', { class: 'bars' }, rows),
        h('div', { class: 'bar-axis', style: { gridTemplateColumns: columns } }, h('span'), h('div', { class: 'ticks' }, ['0', '25', '50', '75', '100%'].map(t => h('span', { text: t }))), h('span'), h('span'), withBefore ? h('span') : null)
    );
}

// ---------- Heat tables: grades or classes against subjects ----------

function heatCell(r, v, { grade = true } = {}) {
    return h('td', { class: 'cell' }, h('span', { class: `chip ${fillClass(r, v)}` }, pct(v), grade && r.as_percent && has(v) ? h('small', { text: gradeOf(r, v) }) : null));
}

// rows: [{ label, students, values: {subject: %}, overall, nsf, before, total }]
function heatTable(r, rows, { first, subjects, gapRow = true }) {
    const withNsf = rows.some(x => has(x.nsf));
    const withBefore = rows.some(x => has(x.before));
    const width = `${Math.floor(62 / (subjects.length + 1))}%`;
    const gaps = subjects.map(name => {
        const values = rows.map(x => x.values[name]).filter(has);
        return values.length > 1 ? Math.round(Math.max(...values)) - Math.round(Math.min(...values)) : null;
    });
    const overall = rows.map(x => x.overall).filter(has);
    return h('table', { class: 'heat' },
        h('thead', {}, h('tr', {},
            h('th', { text: first }),
            h('th', { class: 'num', text: 'Students' }),
            subjects.map(s => h('th', { class: 'cell-head', style: { width }, text: s })),
            h('th', { class: 'cell-head', style: { width }, text: 'Overall' }),
            withNsf ? h('th', { class: 'num', text: 'vs NSF' }) : null,
            withBefore ? h('th', { class: 'num', text: 'Since last' }) : null
        )),
        h('tbody', {},
            rows.map(x => {
                const g = has(x.nsf) ? gapOf(x.overall, x.nsf) : null;
                return h('tr', { class: x.total ? 'total-row' : null },
                    h('td', { class: 'label', text: x.label }),
                    h('td', { class: 'num', text: String(x.students) }),
                    subjects.map(s => heatCell(r, x.values[s])),
                    heatCell(r, x.overall),
                    withNsf ? h('td', { class: 'num' }, g ? h('span', { class: `gap-chip ${g.cls}`, title: `NSF average ${pct(x.nsf)}`, text: g.text }) : null) : null,
                    withBefore ? h('td', { class: 'num' }, has(x.before) ? h('span', { class: `gap-chip ${gapOf(x.overall, x.before).cls}`, title: `Last test ${pct(x.before)}`, text: gapOf(x.overall, x.before).text }) : '–') : null
                );
            }),
            gapRow && rows.length > 1 ? h('tr', { class: 'gap-row' },
                h('td', { text: 'Gap (highest − lowest)' }),
                h('td'),
                gaps.map(g => h('td', { class: 'cell', text: g === null ? '–' : `${g} pts` })),
                h('td', { class: 'cell', text: overall.length > 1 ? `${Math.round(Math.max(...overall)) - Math.round(Math.min(...overall))} pts` : '–' }),
                withNsf ? h('td') : null,
                withBefore ? h('td') : null
            ) : null
        )
    );
}

function gradesHeat(r) {
    const subjects = r.subjects.map(s => s.name);
    const rows = r.sections.map(sec => ({
        label: `Grade ${sec.grade}`,
        students: sec.participation.assessed,
        values: Object.fromEntries(subjects.map(name => [name, (sec.subjects.find(x => x.name === name) || {}).mean])),
        overall: sec.overall.mean,
        nsf: sec.benchmark ? sec.benchmark.mean : null,
        before: ((previousFor({ ...sec, previous: r.previous }) || {}).mean) ?? null
    }));
    rows.push({ label: 'Whole school', students: r.overall.assessed, values: Object.fromEntries(r.subjects.map(s => [s.name, s.mean])), overall: r.overall.mean, total: true,
        before: ((previousFor(r) || {}).mean) ?? null });
    const withNsf = rows.some(x => has(x.nsf));
    return h('section', { class: 'keep' },
        sectionHead('Grade by grade', 'Each grade sat its own paper. Colour: level of the average.'),
        heatTable(r, rows, { first: 'Grade', subjects, gapRow: false }),
        withNsf || r.previous ? h('p', { class: 'section-note', style: { marginTop: '6px' }, text: [
            withNsf ? 'vs NSF: points above or below the average of the NSF schools that took the same paper.' : '',
            r.previous ? `Since last: points up or down since ${r.previous.test}.` : ''
        ].filter(Boolean).join(' ') }) : null
    );
}

function classesHeat(r) {
    if (!r.classes || r.classes.length < 2) return null;
    const subjects = r.subjects.map(s => s.name);
    const rows = r.classes.map(c => ({ label: c.name, students: c.students, values: c.subjects, overall: c.mean }));
    return h('section', { class: 'keep' },
        sectionHead('Classes and sections', 'Average of each class. The last row is the gap between the highest and lowest class.'),
        heatTable(r, rows, { first: 'Class', subjects })
    );
}

// ---------- Question map: every question, coloured by the share of right answers ----------

function questionMap(r) {
    if (r.mode !== 'key' || !r.questions.length) return null;
    const bySubject = r.subjects.map(s => ({ name: s.name, qs: r.questions.filter(q => q.subject === s.name) })).filter(x => x.qs.length);
    const width = Math.max(...bySubject.map(x => x.qs.length));
    return h('section', { class: 'keep' },
        sectionHead('Question map', 'Share of students who answered each question correctly. Red cells are the gaps.'),
        h('div', { class: 'qmap', style: { gridTemplateColumns: `76px repeat(${width}, 1fr)` } },
            bySubject.map(x => [
                h('div', { class: 'q-subject', text: x.name }),
                x.qs.map(q => h('div', { class: `q-cell ${fillClass(r, q.pct_correct)}`, title: q.skill || q.code },
                    h('b', { text: String(Math.round(q.pct_correct)) }),
                    h('span', { text: q.code })
                )),
                Array.from({ length: width - x.qs.length }, () => h('div'))
            ])
        ),
        legend()
    );
}

// ---------- Learning outcomes: biggest gaps and strengths per subject ----------

// "Many chose B (45%) on question M4; the answer is C": a shared misunderstanding to ask about
const manyChose = (o) => (o.misunderstood
    ? `Many chose ${o.misunderstood.option} (${pct(o.misunderstood.pct)}) on question ${o.misunderstood.code}; the answer is ${o.misunderstood.correct}`
    : '');

function loItem(o) {
    const level = levelOf(o.pct_correct);
    const note = manyChose(o);
    return h('li', {},
        h('div', { class: 'lo-head' }, h('span', { class: 'lo-name', text: o.name }), h('span', { class: 'lo-value', text: pct(o.pct_correct) })),
        h('div', { class: 'lo-bar' }, h('div', { class: `bg-${level.key}`, style: { width: `${clamp(o.pct_correct)}%` } })),
        note ? h('div', { class: 'lo-note', text: note }) : null
    );
}

function outcomesSection(r) {
    if (r.mode !== 'key') return null;
    const subjects = r.subjects.filter(s => s.aod && s.aod.length);
    if (!subjects.length) return null;
    return h('section', {},
        sectionHead('Learning gaps and strengths', 'Learning outcomes in each subject, with the share of right answers.'),
        h('div', { class: 'lo-grid', style: { gridTemplateColumns: `repeat(${Math.min(3, subjects.length)}, 1fr)` } },
            subjects.map(s => h('div', { class: 'lo-card keep' },
                h('div', { class: 'lo-card-head' }, h('h3', { text: s.name }), pill(levelOf(s.mean))),
                h('div', { class: 'lo-label gap', text: '▼ Biggest gaps' }),
                h('ul', { class: 'lo-list' }, s.aod.map(loItem)),
                s.achieved.length ? h('div', { class: 'lo-label good', text: '▲ Strengths' }) : h('div'),
                s.achieved.length ? h('ul', { class: 'lo-list' }, s.achieved.map(loItem)) : h('div')
            ))
        )
    );
}

// ---------- Actions for this month ----------

function actionsSection(r) {
    const items = [];
    const keyMode = r.mode === 'key';
    const support = r.as_percent && r.overall.assessed ? levelCounts(r)[0].count : 0;
    const ranked = rankedSubjects(r);

    if (r.sections) {
        const grades = r.sections.filter(x => has(x.overall.mean)).sort((a, b) => a.overall.mean - b.overall.mean);
        if (grades.length > 1 && Math.round(grades[grades.length - 1].overall.mean) - Math.round(grades[0].overall.mean) >= 5) {
            items.push(`Start with grade ${grades[0].grade} (${pct(grades[0].overall.mean)}): it has the most room to grow. Its grade report card lists the topics to re-teach.`);
        }
        if (ranked.length > 1) {
            const low = ranked[ranked.length - 1];
            items.push(`Across the school, ${low.name} is the weakest subject (${pct(low.mean)}). Plan its revision with the ${low.name} teachers of every grade.`);
        }
        if (support) items.push(`Arrange small-group support for the ${plural(support, 'student', 'students')} below 40%. Each grade report card lists them under "Students needing support", with the topics to work on.`);
        if (keyMode) items.push('Share each grade report card with that grade\'s teachers, and its subject pages with each subject teacher.');
    } else {
        const withGaps = ranked.filter(x => x.aod && x.aod.length);
        const low = withGaps[withGaps.length - 1];
        if (low) items.push(`Re-teach in ${low.name}: ${list(low.aod.slice(0, 2).map(o => o.name))}.`);
        else if (ranked.length > 1) items.push(`Plan revision in ${ranked[ranked.length - 1].name}, the weakest subject (${pct(ranked[ranked.length - 1].mean)}).`);

        const misread = r.subjects.flatMap(x => (x.outcomes || []).filter(o => o.misunderstood).map(o => ({ ...o, subject: x.name })))
            .sort((a, b) => b.misunderstood.pct - a.misunderstood.pct)[0];
        if (misread) {
            const m = misread.misunderstood;
            items.push(`In ${misread.subject}, ${pct(m.pct)} of students chose ${m.option} on question ${m.code} (the answer is ${m.correct}). Ask them why before re-teaching: they probably share a misunderstanding.`);
        } else if (withGaps.length > 1) {
            const next = withGaps[withGaps.length - 2];
            items.push(`Re-teach in ${next.name}: ${next.aod[0].name}.`);
        }
        if (support) items.push(`Arrange small-group support for the ${plural(support, 'student', 'students')} below 40% overall (see "Students needing support").`);
        if (keyMode) items.push('Give each subject teacher their subject page, and go through it together.');
    }
    if (!items.length) return null;
    return h('section', { class: 'keep' },
        sectionHead('Actions for this month'),
        h('ol', { class: 'actions' }, items.slice(0, 4).map(text => h('li', { text })))
    );
}

// ---------- Since the last test (shown beside the averages on page 1) ----------

// The previous test's numbers for this paper: the same grade, or the whole test (null if they
// cannot be compared, such as grade 7 now and only grade 6 last time)
function previousFor(r) {
    const p = r.previous;
    if (!p) return null;
    if (p.grades) {
        if (r.grade) return p.grades[r.grade] || null;
        return r.sections ? p : null;
    }
    // A whole school now against one grade last time is not a fair comparison
    if (r.sections && p.grade) return null;
    if (r.grade && p.grade && p.grade !== r.grade) return null;
    return p;
}

// ---------- A page per subject, for the subject teacher ----------

// only: one subject's page (for a subject teacher's pack)
function subjectPages(r, only = null) {
    if (r.mode !== 'key' || !r.as_percent) return [];
    return r.subjects.filter(s => has(s.mean) && s.outcomes && s.outcomes.length && (only === null || s.name === only)).map(s => {
        const support = r.attention ? ((r.attention.subjects.find(x => x.name === s.name) || {}).students || []) : [];
        const ref = has(s.benchmark) ? { label: 'Against the NSF average', value: s.benchmark, note: `NSF average ${pct(s.benchmark)}` }
            : { label: 'Against the overall average', value: r.overall.mean, note: `Overall average ${pct(r.overall.mean)}` };
        const g = has(ref.value) ? gapOf(s.mean, ref.value) : null;
        const outcomes = [...s.outcomes].sort((a, b) => a.pct_correct - b.pct_correct);
        const showName = support.some(x => x.name);
        const showClass = support.some(x => x.class);
        return h('div', { class: 'page-break' },
            running(r, `${s.name}: page for the subject teacher`),
            h('div', { class: 'kpis', style: { gridTemplateColumns: 'repeat(3, 1fr)' } },
                kpi(`${s.name} average`, pct(s.mean), { extra: pill(levelOf(s.mean)), note: `Grade ${gradeOf(r, s.mean)} · ${plural(s.questions, 'question', 'questions')}` }),
                g ? kpi(ref.label, g.cls === 'same' ? 'Same' : `${g.text} pts`, { cls: g.cls === 'same' ? '' : g.cls, note: ref.note }) : null,
                kpi('Students below 40%', String(support.length), { cls: support.length ? 'alert' : '', note: `of ${r.overall.assessed} who took the test` })
            ),
            h('section', {},
                sectionHead('Learning outcomes, weakest first', 'Start re-teaching at the top of the list.'),
                h('table', { class: 'outcomes' },
                    h('thead', {}, h('tr', {},
                        h('th', { text: 'Learning outcome' }),
                        h('th', { text: 'Questions' }),
                        h('th', { style: { width: '24%' }, text: 'Students who got it right' }),
                        h('th', { class: 'num', text: '%' })
                    )),
                    h('tbody', {}, outcomes.map(o => {
                        const level = levelOf(o.pct_correct);
                        const note = manyChose(o);
                        return h('tr', {},
                            h('td', {}, o.name, note ? h('div', { class: 'lo-note', text: note }) : null),
                            h('td', { class: 'muted', text: o.questions.join(', ') }),
                            h('td', {}, h('div', { class: 'lo-bar' }, h('div', { class: `bg-${level.key}`, style: { width: `${clamp(o.pct_correct)}%` } }))),
                            h('td', { class: 'num' }, h('b', { text: pct(o.pct_correct) }))
                        );
                    }))
                ),
                h('p', { class: 'section-note', style: { marginTop: '6px' }, text: `With ${r.options || 4} options, guessing alone gets about ${r.chance_level}% right: an outcome near that level has not really been learnt yet.` })
            ),
            h('section', {},
                sectionHead(`Students below 40% in ${s.name}`, support.length ? '"Work on": the learning outcomes each student should start with.' : ''),
                support.length ? h('table', { class: 'heat students' },
                    h('thead', {}, h('tr', {},
                        h('th', { text: 'Roll no.' }),
                        showName ? h('th', { text: 'Name' }) : null,
                        showClass ? h('th', { text: 'Class' }) : null,
                        h('th', { class: 'cell-head', style: { width: '72px' }, text: s.name }),
                        h('th', { text: 'Work on' })
                    )),
                    h('tbody', {}, support.map(x => h('tr', {},
                        h('td', { text: x.roll }),
                        showName ? h('td', { text: x.name }) : null,
                        showClass ? h('td', { text: x.class }) : null,
                        heatCell(r, x.score),
                        h('td', { class: 'topics', text: x.focus.slice(0, 2).join('; ') })
                    )))
                ) : h('p', { class: 'muted', text: `No student scored below 40% in ${s.name}.` })
            )
        );
    });
}

// ---------- Students ----------

function supportPage(r) {
    const a = r.attention;
    if (!a) return null;
    // Each student's focus topics, from the subjects they scored below 40% in
    const topics = new Map();
    for (const s of a.subjects) {
        for (const x of s.students) {
            const id = `${x.class}|${x.roll}|${x.name}`;
            topics.set(id, [...(topics.get(id) || []), ...x.focus]);
        }
    }
    const rows = a.overall;
    const showName = rows.some(x => x.name);
    const showClass = rows.some(x => x.class);
    const alsoOne = new Set(a.subjects.flatMap(s => s.students.map(x => `${x.class}|${x.roll}|${x.name}`)));
    rows.forEach(x => alsoOne.delete(`${x.class}|${x.roll}|${x.name}`));
    return h('section', { class: rows.length <= 15 ? 'keep' : null },
        sectionHead('Students needing support'),
        h('p', { class: 'section-note', style: { margin: '0 0 6px' }, text: rows.length
            ? `${plural(rows.length, 'student', 'students')} scored below 40% overall.${r.mode === 'key' ? ' "Work on" lists the learning outcomes to start with.' : ''}`
            : 'No student scored below 40% overall.' }),
        rows.length ? h('table', { class: 'heat students' },
            h('thead', {}, h('tr', {},
                h('th', { text: 'Roll no.' }),
                showName ? h('th', { text: 'Name' }) : null,
                showClass ? h('th', { text: 'Class' }) : null,
                h('th', { class: 'cell-head', style: { width: '72px' }, text: 'Overall' }),
                h('th', { text: 'Below 40% in' }),
                r.mode === 'key' ? h('th', { text: 'Work on' }) : null
            )),
            h('tbody', {}, rows.map(x => h('tr', {},
                h('td', { text: x.roll }),
                showName ? h('td', { text: x.name }) : null,
                showClass ? h('td', { text: x.class }) : null,
                heatCell(r, x.overall),
                h('td', { text: x.subjects.join(', ') }),
                r.mode === 'key' ? h('td', { class: 'topics', text: [...new Set(topics.get(`${x.class}|${x.roll}|${x.name}`) || [])].slice(0, 3).join('; ') }) : null
            )))
        ) : null,
        alsoOne.size ? h('p', { class: 'section-note', style: { marginTop: '8px' }, text: `${plural(alsoOne.size, 'more student scored', 'more students scored')} below 40% in one subject but not overall. They show as red cells in the student results.` }) : null
    );
}

function studentsPage(r) {
    const subjects = r.subjects.map(s => s.name);
    const showName = r.students.some(s => s.name);
    const showClass = r.students.some(s => s.class);
    const value = (v) => (r.as_percent ? pct(v) : (has(v) ? String(v) : '–'));
    const width = `${Math.floor(60 / (subjects.length + 1))}%`;
    return h('div', { class: 'page-break' },
        running(r, 'Student results'),
        h('p', { class: 'section-note', style: { margin: '8px 0' }, text: `${plural(r.participation.listed, 'student', 'students')}, by ${showClass ? 'class and ' : ''}roll number. Colour: level of each score.` }),
        h('table', { class: 'heat students' },
            h('thead', {}, h('tr', {},
                h('th', { text: 'Roll no.' }),
                showName ? h('th', { text: 'Name' }) : null,
                showClass ? h('th', { text: 'Class' }) : null,
                subjects.map(s => h('th', { class: 'cell-head', style: { width }, text: s })),
                h('th', { class: 'cell-head', style: { width }, text: 'Overall' })
            )),
            h('tbody', {}, r.students.map(s => h('tr', {},
                h('td', { text: s.roll }),
                showName ? h('td', { text: s.name }) : null,
                showClass ? h('td', { text: s.class }) : null,
                s.absent
                    ? h('td', { class: 'absent', colspan: subjects.length + 1, text: 'Absent (answer sheet empty)' })
                    : [
                        subjects.map(x => h('td', { class: 'cell' }, h('span', { class: `chip ${fillClass(r, s.subjects[x])}` }, value(s.subjects[x]),
                            r.as_percent && has(s.subjects[x]) ? h('small', { text: gradeOf(r, s.subjects[x]) }) : null))),
                        h('td', { class: 'cell' }, h('span', { class: `chip ${fillClass(r, s.overall)}` }, value(s.overall),
                            r.as_percent && has(s.overall) ? h('small', { text: gradeOf(r, s.overall) }) : null))
                    ]
            )))
        )
    );
}

// ---------- The whole card ----------

// The pages for one paper (the whole upload, or one grade)
function paperPages(r, report) {
    const detail = h('div', { class: 'page-break' }, running(r, r.mode === 'key' ? 'Questions and learning outcomes' : 'Classes and students needing support'));
    [questionMap(r), outcomesSection(r), classesHeat(r), supportPage(r)].forEach(s => s && detail.appendChild(s));
    if (detail.children.length > 1) report.appendChild(detail);
    subjectPages(r).forEach(page => report.appendChild(page));
    report.appendChild(studentsPage(r));
}

const signOff = (r) => h('p', { class: 'sign-off', text: `Prepared by NorthSouth Foundation on ${r.report_date}. Colours, grades and terms are explained in the guide "How to read your report card".` });

function render(r) {
    const report = document.getElementById('report');
    document.title = `${r.school.name} - school report card`;
    report.appendChild(header(r));
    report.appendChild(kpis(r));

    if (!r.sections) {
        [takeaways(r), actionsSection(r), spreadSection(r), subjectsSection(r)].forEach(s => s && report.appendChild(s));
        report.appendChild(signOff(r));
        paperPages(r, report);
        return;
    }

    [takeaways(r), actionsSection(r), spreadSection(r), gradesHeat(r)].forEach(s => s && report.appendChild(s));
    report.appendChild(signOff(r));
    for (const sec of r.sections) {
        const first = h('div', { class: 'page-break' },
            h('div', { class: 'page-head' },
                h('h2', { text: `Grade ${sec.grade}` }),
                h('span', { class: 'muted', text: [r.school.name, r.test.name].filter(Boolean).join(' · ') })
            ),
            kpis({ ...sec, previous: r.previous }));
        const withPrevious = { ...sec, previous: r.previous };
        [takeaways(withPrevious), actionsSection(sec), spreadSection(sec), subjectsSection(withPrevious)].forEach(s => s && first.appendChild(s));
        report.appendChild(first);
        paperPages(sec, report);
    }
}

// ---------- Split for a test with several grades ----------

// The school summary (?view=summary): page 1 of the whole card, emailed with the grade report cards
function renderSummary(r) {
    const report = document.getElementById('report');
    document.title = `${r.school.name} - school summary`;
    report.appendChild(header(r, 'School summary'));
    report.appendChild(kpis(r));
    [takeaways(r), actionsSection(r), spreadSection(r), gradesHeat(r)].forEach(s => s && report.appendChild(s));
    const grades = r.sections.map(x => x.grade);
    report.appendChild(h('p', { class: 'grade-cards' },
        h('b', { text: 'Sent with this summary: ' }),
        `a report card for each grade (${grades.length === 1 ? 'grade' : 'grades'} ${list(grades)}). Share each one with that grade's teachers: it has the grade's learning gaps, a page for each subject teacher, and the students who need support.`
    ));
    report.appendChild(signOff(r));
}

// One grade's report card (?view=grade&grade=7): the same as the card of a one-grade test
function renderGradeCard(r, sec) {
    const report = document.getElementById('report');
    const g = { ...sec, previous: r.previous };
    document.title = `${r.school.name} - grade ${sec.grade} report card`;
    report.appendChild(header(g, `Grade ${sec.grade} report card`));
    report.appendChild(kpis(g));
    [takeaways(g), actionsSection(g), spreadSection(g), subjectsSection(g)].forEach(s => s && report.appendChild(s));
    report.appendChild(signOff(g));
    paperPages(g, report);
}

// A subject teacher's pack (?view=subject&subject=Math): the subject's page for every grade
function renderSubjectPack(r, subject) {
    const report = document.getElementById('report');
    const pages = (r.sections || [r]).flatMap(sec => subjectPages(sec, subject));
    if (!pages.length) return false;
    document.title = `${r.school.name} - ${subject} teacher pack`;
    pages[0].classList.remove('page-break');
    pages.forEach(page => report.appendChild(page));
    return true;
}

// ---------- The guide: "How to read your report card" (?view=guide) ----------
// The report card only shows results; every explanation is here. It is made from the same data,
// so the grade scale, guessing level and NSF average match the report card it comes with.

function guideSection(title, ...children) {
    return h('section', { class: 'guide-section keep' }, h('h2', { text: title }), children);
}

function terms(rows) {
    return h('dl', { class: 'terms' }, rows.filter(Boolean).map(([term, text]) => [h('dt', { text: term }), h('dd', { text })]));
}

function renderGuide(r) {
    const report = document.getElementById('report');
    document.title = `How to read your report card - ${r.school.name}`;
    const keyMode = r.mode === 'key';
    const several = !!(r.sections && r.sections.length > 1);
    const o = r.overall;

    report.appendChild(h('header', { class: 'head' },
        h('img', { class: 'logo', src: 'nsf-logo.png', alt: 'NorthSouth Foundation' }),
        h('div', { class: 'head-text' },
            h('div', { class: 'eyebrow', text: 'Guide' }),
            h('h1', { text: 'How to read your report card' }),
            h('div', { class: 'meta', text: [r.school.name, r.test.name].filter(Boolean).join('   ·   ') })
        )
    ));
    report.appendChild(h('p', { class: 'guide-lead', text: several
        ? 'This guide explains the school summary and the grade report cards that came with it. The summary is for the principal; each grade report card is for that grade\'s teachers, with a page for each subject teacher.'
        : 'This guide explains each part of the school report card that came with it. Page 1 is for the principal; the subject pages are for the subject teachers.' }));

    // 1. Where things are
    const pages = [
        several
            ? ['Summary', 'School summary', 'One page for the principal: key numbers, key takeaways, actions for this month, where the students are, and each grade by subject, with the change since the school\'s last NSF test (when there was one).']
            : ['Page 1', 'Overview', 'Key numbers, key takeaways, actions for this month, where the students are, and each subject, with the change since the school\'s last NSF test (when there was one).'],
        several ? ['Grade cards', 'One report card per grade', 'Each grade sat its own paper, so each grade has its own report card. Its page 1 is the grade\'s overview, then come the pages below.'] : null,
        keyMode ? ['', 'Questions and learning outcomes', 'The question map, the biggest learning gaps and strengths in each subject, and the classes compared.'] : null,
        ['', 'Students needing support', `Students who scored below 40% overall${keyMode ? ', with the learning outcomes each should work on' : ''}.`],
        keyMode ? ['', 'Subject pages', 'One page per subject to hand to the subject teacher: every learning outcome from weakest to strongest, and the students below 40% in that subject.'] : null,
        ['', 'Student results', 'Every student\'s score and grade in each subject and overall.']
    ].filter(Boolean);
    report.appendChild(guideSection('What is in the report card',
        h('table', { class: 'guide-table' }, h('tbody', {}, pages.map(([where, part, what]) => h('tr', {},
            h('td', { class: 'guide-where', text: where }),
            h('td', { class: 'guide-part' }, h('b', { text: part })),
            h('td', { text: what })
        ))))
    ));

    // 2. Colours
    const meaning = {
        support: 'Most of it is not learnt yet. These students and topics need help first.',
        developing: 'Partly learnt. Practice and some re-teaching will move it up.',
        ontrack: 'Mostly learnt. Keep it going.',
        strong: 'Learnt well.'
    };
    report.appendChild(guideSection('Colours',
        h('p', { class: 'guide-text', text: 'Every score on the report card is coloured by its level. The same four colours are used for students, subjects, classes, grades and questions. For a question or a learning outcome, the colour shows the share of students who got it right.' }),
        h('table', { class: 'guide-table level-table' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Level' }), h('th', { text: 'Score' }), h('th', { text: 'Grades' }), h('th', { text: 'What it means' }))),
            h('tbody', {}, LEVELS.slice().reverse().map(l => h('tr', {},
                h('td', {}, pill(l)),
                h('td', { class: 'nowrap', text: l.range }),
                h('td', { class: 'nowrap', text: l.grades }),
                h('td', { text: meaning[l.key] })
            )))
        ),
        h('p', { class: 'guide-text muted', text: 'The score or the level\'s name is always printed with the colour, so the report card can be read when printed in black and white.' })
    ));

    // 3. Grades
    report.appendChild(guideSection('Grades',
        h('p', { class: 'guide-text', text: 'Every student gets a grade for each subject and overall, and so do the school, each subject and each class. A grade is a score range: it describes the score and is not a pass or fail.' }),
        h('table', { class: 'guide-table grade-table' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Grade' }), h('th', { text: 'Score' }), h('th', { text: 'Meaning' }))),
            h('tbody', {}, r.bands.slice().reverse().map(b => h('tr', {},
                h('td', {}, h('b', { text: b.grade })),
                h('td', { class: 'nowrap', text: b.range }),
                h('td', { text: b.name })
            )))
        ),
        h('p', { class: 'guide-text muted', text: 'The grade goes with the whole-number score printed on the report card, so a score shown as 91% is always an O and 90% is always an A+.' })
    ));

    // 4. The numbers on page 1
    report.appendChild(guideSection('The numbers on page 1',
        terms([
            ['School average', 'All the students\' scores added up and divided by the number of students who took the test.'],
            ['Half the students scored ... or more', `The median: the middle score. When a few students score very low, it shows the typical student better than the average.${has(o.median) ? ` For your school it is ${pct(o.median)}.` : ''}`],
            r.benchmark || several
                ? ['Compared with the NSF average', 'Points above (▲) or below (▼) the average of the NSF schools that took the same paper and whose results are approved, your school included. Each school counts once. Schools are never ranked.']
                : null,
            ['Gap between subjects', 'Shown when there is no NSF average yet: the points between the strongest and the weakest subject.'],
            ['Students assessed', 'Students who took the test. A student whose answer sheet is completely empty is counted as absent and left out of every average, rather than counted as 0.'],
            ['Students needing support', 'Students who scored below 40% overall (grade C or D).'],
            ['Key takeaways', 'The most important differences in the numbers: ▼ marks a gap, ▲ a strength.'],
            ['Actions for this month', 'Suggested first steps, worked out from the gaps. Adapt them with your teachers.'],
            ['vs NSF / vs average', 'Beside each subject: points above or below the NSF average for that subject, or, before there is one, the school\'s overall average.'],
            ['Since last', 'When your school took an earlier NSF test, the points each average went up (▲) or down (▼) since then, and the last score on the average card. Each test is a different paper, so part of a change can come from an easier or harder paper. Where both tests have an NSF average, the key takeaways also say how the gap to it changed: that is the fairer comparison, because it is measured against the other schools on the same paper.']
        ])
    ));

    // 5. Questions and learning outcomes
    if (keyMode) {
        report.appendChild(guideSection('Questions and learning outcomes',
            terms([
                ['Question map', 'One cell per question, in each subject: the share of students who answered it correctly, with the question number under it. Red cells are the gaps.'],
                ['Learning outcome', 'What a question tests, such as "Division of decimal numbers". Several questions can test the same outcome; the report adds up their answers.'],
                ['Biggest gaps', 'In each subject, the learning outcomes with the fewest right answers, weakest first. These are the topics to re-teach first.'],
                ['Strengths', 'The learning outcomes most students answered correctly (50% or more, and clearly above guessing).'],
                ['Many chose ...', 'When many students chose the same wrong option, more than guessing would explain, they probably share a misunderstanding. Ask them why they chose it before re-teaching.'],
                ['Guessing level', `With ${r.options || 4} options to choose from, a student who guesses gets about ${r.chance_level}% right. A result near that level has not really been learnt yet.`],
                ['Gap (highest − lowest)', 'Under the classes: the points between the highest and the lowest class in each subject. A big gap means one section needs more support.']
            ])
        ));
    }

    // 6. Students
    report.appendChild(guideSection('Students',
        terms([
            ['Students needing support', `Students below 40% overall.${keyMode ? ' "Work on" lists up to three learning outcomes each student got wrong, the ones they got most wrong first; among those, the ones most classmates got right come first, as they are usually the quickest to fix.' : ''} Students below 40% in only one subject show as red cells in the student results${keyMode ? ' and are listed on that subject\'s page' : ''}.`],
            ['Student results', 'One row per student, by class and roll number, with each score coloured by its level and the grade beside it.']
        ])
    ));

    // 7. Using it
    report.appendChild(guideSection('Using the report card',
        h('ol', { class: 'guide-steps' },
            h('li', { text: several ? 'Read the school summary and agree the actions for this month with your teachers.' : 'Read page 1 and agree the actions for this month with your teachers.' }),
            several ? h('li', { text: 'Share each grade report card with that grade\'s teachers.' }) : null,
            keyMode ? h('li', { text: 'Give each subject teacher their subject page. Start re-teaching at the top of its list of learning outcomes.' }) : null,
            h('li', { text: 'Arrange small-group support for the students needing support, with the topics listed for each of them.' }),
            h('li', { text: 'At the next NSF test, page 1 will show how the school has changed since this one.' })
        )
    ));
    if (keyMode) {
        report.appendChild(guideSection('Detailed report for teachers',
            h('p', { class: 'guide-text', text: 'A longer version of the report card, with every question in a table and the wrong answer most students chose, can be downloaded from your school\'s login, or asked for from NSF.' }),
            several ? h('p', { class: 'guide-text', text: 'Also from your school\'s login: a pack for each subject, with that subject\'s page for every grade, for a teacher who teaches the subject in several grades; and every grade in one PDF.' }) : null
        ));
    }

    report.appendChild(h('p', { class: 'sign-off', text: `Prepared by NorthSouth Foundation on ${r.report_date}. Questions about the report card? Reply to the email it came with.` }));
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
        const r = data.report;
        const view = params.get('view');
        if (view === 'guide') renderGuide(r);
        else if (view === 'summary' || view === 'grade') {
            if (!r.sections) return fail('This test has only one grade, so it has one report card');
            if (view === 'summary') renderSummary(r);
            else {
                const sec = r.sections.find(x => x.grade === params.get('grade'));
                if (!sec) return fail('This test has no such grade');
                renderGradeCard(r, sec);
            }
        } else if (view === 'subject') {
            if (!renderSubjectPack(r, params.get('subject'))) return fail('This test has no pages for that subject');
        } else render(r);
        await Promise.all([...document.images].map(img => (img.complete ? null : new Promise(done => { img.onload = img.onerror = done; }))));
        document.body.dataset.ready = 'true';
    } catch (err) {
        console.error('Render error:', err);
        fail(`Error rendering report: ${err.message}`);
    }
}

renderReport();
