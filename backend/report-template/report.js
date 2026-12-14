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

function bandName(r, key) {
    const band = r.bands.find(b => b.key === key);
    return band ? band.name : '';
}

function bandSwatch(key) {
    return h('span', { class: `swatch band-${key}` });
}

// ---------- Page 1: overview ----------

function header(r) {
    const meta = [
        r.school.district,
        r.test.name,
        r.test.class_name ? `Class ${r.test.class_name}` : '',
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

function runningHead(r, title) {
    return h('div', { class: 'running-head' },
        h('strong', { text: title }),
        h('span', { text: [r.school.name, r.test.name].filter(Boolean).join(' · ') })
    );
}

function tiles(r) {
    const o = r.overall;
    const p = r.participation;
    const b = r.benchmark;
    const list = [];

    let averageNote = o.band ? `${bandName(r, o.band)} band` : '';
    if (b && o.mean !== null) {
        const diff = Math.round(o.mean - b.mean);
        averageNote = diff > 0 ? `${diff} point${diff === 1 ? '' : 's'} above the NSF average`
            : diff === 0 ? 'Same as the NSF average'
                : `NSF average: ${pct(b.mean)}`;
    }
    list.push({ label: 'School average', value: pct(o.mean), note: averageNote, hero: true });
    list.push({ label: 'Typical student (median)', value: pct(o.median), note: 'Half the students scored this or more' });
    list.push({
        label: 'Students assessed',
        value: String(p.assessed),
        note: p.absent ? `of ${p.listed} on the list; ${p.absent} absent` : 'Every student on the list'
    });
    if (b) {
        list.push({ label: 'NSF average for this test', value: pct(b.mean), note: `Average of ${b.schools} schools` });
    } else {
        const fifty = o.bands.filter(x => x.key === 'proficient' || x.key === 'advanced').reduce((n, x) => n + x.count, 0);
        list.push({ label: 'Scored 50% or more', value: String(fifty), note: o.assessed ? `${pct((fifty / o.assessed) * 100)} of the students` : '' });
    }

    return h('div', { class: 'tiles' }, list.map(t =>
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

function bandsSection(r) {
    const o = r.overall;
    if (!o.assessed) return null;
    const parts = o.bands.filter(b => b.count > 0);
    return h('section', { class: 'keep' },
        h('h2', { text: 'How the students are spread' }),
        h('p', { class: 'section-intro', text: 'Each student is placed in a band by their overall score. The bands describe how secure the student is with the skills tested; they are not pass or fail.' }),
        h('div', { class: 'band-bar', role: 'img', 'aria-label': o.bands.map(b => `${b.name}: ${b.count} students`).join(', ') },
            parts.map(b => h('div', {
                class: `band-part band-${b.key} ${b.key === 'beginning' || b.key === 'developing' ? 'light' : 'dark'}`,
                style: { flex: `${b.count} 1 0` },
                // The share is printed inside only when the block is wide enough for it
                text: b.pct >= 7 ? pct(b.pct) : ''
            }))
        ),
        h('div', { class: 'legend' }, o.bands.map(b =>
            h('span', { class: 'legend-item' }, bandSwatch(b.key),
                h('span', {}, h('b', { text: b.name }), ` (${b.range}): ${plural(b.count, 'student', 'students')}`))
        ))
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
            h('div', { class: 'subject-name' }, s.name, s.questions ? h('small', { text: `${s.questions} questions` }) : null),
            percentScale
                ? meter(s.mean, { refs: [s.benchmark !== null ? { at: s.benchmark, label: `NSF ${pct(s.benchmark)}` } : null] })
                : h('div'),
            h('div', { class: 'subject-value', text: percentScale ? pct(s.mean) : String(Math.round(s.mean * 10) / 10) })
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

// ---------- Page 2: strengths, focus, classes ----------

function skillLabel(q) {
    return q.skill ? q.skill : q.subject;
}

function skillCard(kind, title, intro, items, r) {
    return h('div', { class: `skill-card ${kind}` },
        h('h3', { text: title }),
        h('p', { class: 'section-intro', style: { marginBottom: '0' }, text: intro }),
        h('ul', { class: 'skill-list' }, items.map(q => h('li', { class: 'skill-item' },
            h('div', { class: 'skill-item-head' },
                h('span', { class: 'code', text: q.code }),
                h('span', { class: 'skill-text', text: skillLabel(q) }),
                h('span', { class: 'skill-value', text: pct(q.pct_correct) })
            ),
            meter(q.pct_correct, { thin: true }),
            kind === 'focus'
                ? h('div', { class: 'skill-hint', text: focusHint(q) })
                : h('div', { class: 'skill-hint', text: q.subject })
        )))
    );
}

function focusHint(q) {
    const parts = [q.subject];
    if (q.misunderstood) {
        parts.push(`most common wrong answer ${q.top_wrong.option} (${pct(q.top_wrong.pct)} chose it); correct answer ${q.correct}`);
    } else {
        parts.push(`correct answer ${q.correct}`);
    }
    if (q.pct_blank >= 15) parts.push(`${pct(q.pct_blank)} left it blank`);
    return parts.join(' · ');
}

function strengthsSection(r) {
    if (!r.strengths.length) return null;
    return h('section', {},
        h('div', { class: 'two-col' },
            skillCard('strength', 'Strengths to build on', 'The questions the most students answered correctly.', r.strengths, r),
            skillCard('focus', 'Where to focus', 'The questions to revisit first. A common wrong answer shows what students are mixing up.', r.focus, r)
        )
    );
}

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

function howToRead(r) {
    const items = [
        'Average: all students\' scores added up and divided by the number of students. Median: the middle score; half the students scored this or more. When a few students score very low, the median shows the typical student better than the average.',
        `Bands: ${r.bands.slice().reverse().map(b => `${b.name} (${b.range})`).join(', ')}.`,
        'Absent: a student whose answer sheet is completely empty is counted as absent and left out of every average, rather than counted as 0.'
    ];
    if (r.mode === 'key') {
        items.push(`% correct: the share of the students who took the test that chose the right answer to a question. With four options, guessing alone would get about ${r.chance_level}% right.`);
    }
    if (r.benchmark) {
        items.push(`NSF average: the average of the ${r.benchmark.schools} schools whose results for this test have been approved, this school included. Each school counts once. Schools are not ranked.`);
    }
    return h('section', { class: 'keep' },
        h('div', { class: 'note-box' },
            h('b', { text: 'How to read this report' }),
            h('ul', {}, items.map(t => h('li', { text: t })))
        )
    );
}

// ---------- Skill by skill ----------

function skillsPages(r) {
    if (r.mode !== 'key' || !r.questions.length) return null;
    const blocks = r.subjects.map(s => {
        const qs = r.questions.filter(q => q.subject === s.name);
        return h('div', { class: 'subject-block keep' },
            h('h3', {}, s.name, h('span', { text: `${qs.length} questions · average ${pct(s.mean)}` })),
            h('table', { class: 'compact' },
                h('thead', {}, h('tr', {},
                    h('th', { text: 'Q' }),
                    h('th', { text: 'Skill' }),
                    h('th', { class: 'cell-meter', text: 'Students who answered correctly' }),
                    h('th', { class: 'num', text: '%' }),
                    h('th', { class: 'cell-note', text: 'Note' })
                )),
                h('tbody', {}, qs.map(q => h('tr', {},
                    h('td', {}, h('span', { class: 'code', text: q.code })),
                    h('td', { text: q.skill || '' }),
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
        runningHead(r, 'Skill by skill'),
        h('p', { class: 'section-intro', style: { marginTop: '8px' }, text: `For every question: the share of students who chose the right answer. The dashed line marks ${r.chance_level}%, about what guessing alone would give. A question below it usually means many students share the same misunderstanding: where one wrong answer was chosen by more students than the right one (and by at least 30%), the note shows it.` }),
        blocks
    );
}

// ---------- Student list ----------

function studentsPage(r) {
    const subjects = r.subjects.map(s => s.name);
    const percentScale = r.as_percent;
    const value = (v) => (v === null || v === undefined ? '–' : percentScale ? pct(v) : String(v));
    return h('div', { class: 'page-break' },
        runningHead(r, 'Student results'),
        h('p', { class: 'section-intro', style: { marginTop: '8px' }, text: `${plural(r.participation.listed, 'student', 'students')}, by class and roll number.` }),
        h('table', { class: 'compact' },
            h('thead', {}, h('tr', {},
                h('th', { text: 'Roll no.' }),
                h('th', { text: 'Name' }),
                h('th', { text: 'Class' }),
                subjects.map(s => h('th', { class: 'num', text: s })),
                h('th', { class: 'num', text: 'Overall' }),
                h('th', { text: 'Band' })
            )),
            h('tbody', {}, r.students.map(s => h('tr', {},
                h('td', { text: s.roll }),
                h('td', { text: s.name }),
                h('td', { text: s.class }),
                s.absent
                    ? h('td', { class: 'absent', colspan: subjects.length + 2, text: 'Absent (answer sheet empty)' })
                    : [
                        subjects.map(x => h('td', { class: 'num', text: value(s.subjects[x]) })),
                        h('td', { class: 'num' }, h('b', { text: value(s.overall) }))
                    ],
                h('td', {}, s.band ? h('span', { class: 'band-cell' }, bandSwatch(s.band), bandName(r, s.band)) : null)
            )))
        )
    );
}

// ---------- The whole report ----------

function render(r) {
    const report = document.getElementById('report');
    document.title = `${r.school.name} - school report card`;

    // Page 1: overview
    report.appendChild(header(r));
    report.appendChild(tiles(r));
    [findingsSection(r), bandsSection(r), subjectsSection(r)].forEach(s => s && report.appendChild(s));

    // Page 2: strengths, focus, classes, how to read
    const second = h('div', { class: 'page-break' }, runningHead(r, 'Strengths and next steps'));
    [strengthsSection(r), classesSection(r), howToRead(r)].forEach(s => s && second.appendChild(s));
    second.appendChild(h('p', { class: 'sign-off', text: `Prepared by NorthSouth Foundation on ${r.report_date}.` }));
    report.appendChild(second);

    const skills = skillsPages(r);
    if (skills) report.appendChild(skills);
    report.appendChild(studentsPage(r));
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

        render(data.report);
        // Wait for the logo so it is in the PDF
        await Promise.all([...document.images].map(img => img.complete ? null : new Promise(done => { img.onload = img.onerror = done; })));
        document.body.dataset.ready = 'true';
    } catch (err) {
        console.error('Render error:', err);
        fail(`Error rendering report: ${err.message}`);
    }
}

renderReport();
