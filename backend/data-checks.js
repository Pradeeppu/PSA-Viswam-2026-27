// Checks an answer-key upload for signs that the data, not the students, explains the scores,
// so an admin can look before approving. Low scores have several possible causes that look the
// same on a report card (average around 20%, every student "Beginning"):
//   - answers typed one column to the left or right      -> "shifted"
//   - an answer key for another version of the paper      -> "majority_wrong"
//   - students guessing (all four options about equally)  -> "guessing"
//   - papers not finished, or pages not typed in          -> "blanks"
//   - copied sheets, or a short-cut while typing          -> "duplicates", "one_letter"
//   - an average below what guessing alone would give     -> "below_chance"
// Each check returns { code, level: 'warning' | 'info', title, detail, items? }.
// Nothing is blocked: the admin reads the checks and decides.
const { answerOptions, subjectsOf } = require('./answer-key');
const { keyGrades, questionsFor, parseGrade } = require('./grades');

const SHIFT_GAIN = 10;          // points the average would rise if answers moved one column
const MAJORITY_WRONG = 50;      // % of students choosing the same wrong option
const MAJORITY_WRONG_SHARE = 20; // % of questions like that before it is a warning
const FLAT_SHARE = 60;          // % of questions with no option above FLAT_TOP before it looks like guessing
const FLAT_TOP = 40;
const BLANK_WARNING = 20;       // % of answers left blank
const BLANK_INFO = 10;
const ONE_LETTER = 80;          // % of a sheet's answers that are the same letter
const MIN_ANSWERS = 10;         // answers on a sheet before duplicate / one-letter checks apply
const MIN_SHARED_WRONG = 3;     // identical sheets must share at least this many wrong answers to look copied
const Z_BELOW = -3;             // how far below chance before it is unlikely to be luck

const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch { return {}; } };
// Rounded to one decimal first, as the report card does, so both show the same whole number
const pct = (n) => `${Math.round(Math.round(n * 10) / 10)}%`;
const listCodes = (codes, max = 12) => codes.length > max ? `${codes.slice(0, max).join(', ')} and ${codes.length - max} more` : codes.join(', ');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// With a key for several grades each grade sat a different paper, so each is checked on its own
// and every check says which grade it is about
function dataChecks({ students, questions }) {
    const grades = keyGrades(questions);
    if (grades.length <= 1) return checkSheets({ students, questions });
    const checks = grades.flatMap(grade => checkSheets({
        students: students.filter(s => (parseGrade(s.class) || (grades.length === 1 ? grade : null)) === grade),
        questions: questionsFor(questions, grade)
    }).map(c => ({ ...c, grade, title: `Grade ${grade}: ${c.title}` })));
    return checks.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warning' ? -1 : 1));
}

function checkSheets({ students, questions }) {
    if (!questions || !questions.length) return [];
    const sheets = students.map(s => ({ roll: s.roll_number || '', klass: s.class || '', answers: parse(s.answers) }))
        .filter(s => questions.some(q => s.answers[q.code]));   // absent students are left out
    const n = sheets.length;
    if (n === 0) return [];
    const options = answerOptions(questions);
    const chance = 100 / options.length;
    const subjects = subjectsOf(questions);
    const isRight = (q, a) => !!a && q.correct.includes(a);
    const checks = [];

    // Average score if each subject's answers are read one column earlier or later
    const averageWith = (shift) => {
        let got = 0;
        for (const s of sheets) {
            for (const subject of subjects) {
                const qs = questions.filter(q => q.subject === subject);
                qs.forEach((q, i) => { const from = qs[i + shift]; if (from && isRight(q, s.answers[from.code])) got += 1; });
            }
        }
        return (got / (n * questions.length)) * 100;
    };
    const base = averageWith(0);
    const [later, earlier] = [averageWith(1), averageWith(-1)];
    const best = later >= earlier ? { avg: later, dir: 'right' } : { avg: earlier, dir: 'left' };
    if (best.avg - base >= SHIFT_GAIN) {
        checks.push({
            code: 'shifted', level: 'warning',
            title: 'Answers may be typed one column out of place',
            detail: `If every answer is moved one question to the ${best.dir === 'right' ? 'left' : 'right'}, the average rises from ${pct(base)} to ${pct(best.avg)}. This usually means the answers were typed one column to the ${best.dir} of where they belong. Compare a few rows with the students' papers before approving.`
        });
    }

    // Answers chosen per question
    const perQuestion = questions.map(q => {
        const counts = Object.fromEntries(options.map(o => [o, 0]));
        let answered = 0;
        for (const s of sheets) { const a = s.answers[q.code]; if (a && counts[a] !== undefined) { counts[a]++; answered++; } }
        const shares = Object.fromEntries(options.map(o => [o, (counts[o] / n) * 100]));
        const wrong = options.filter(o => !q.correct.includes(o)).sort((a, b) => shares[b] - shares[a])[0];
        return { q, shares, answered, topWrong: wrong, topWrongPct: shares[wrong] };
    });

    const majority = perQuestion.filter(p => p.topWrongPct >= MAJORITY_WRONG);
    if (majority.length) {
        const share = (majority.length / questions.length) * 100;
        checks.push({
            code: 'majority_wrong', level: share >= MAJORITY_WRONG_SHARE ? 'warning' : 'info',
            title: share >= MAJORITY_WRONG_SHARE ? 'Check the answer key: most students chose the same "wrong" answer in many questions' : 'A few questions where most students chose the same wrong answer',
            detail: `In ${plural(majority.length, 'question', 'questions')} at least half of the students chose the same answer, and the key says it is wrong. Either the key is wrong for ${majority.length === 1 ? 'it' : 'them'} (for example a key for another version of the paper), or the students share a misunderstanding. Check ${majority.length === 1 ? 'it' : 'these'} against the question paper.`,
            items: majority.map(p => `${p.q.code}: ${pct(p.topWrongPct)} chose ${p.topWrong}, key says ${p.q.correct.join('/')}`)
        });
    }

    // Guessing: for most questions no option stands out
    const flat = perQuestion.filter(p => p.answered >= n / 2 && Math.max(...Object.values(p.shares)) < FLAT_TOP);
    if (n >= 10 && (flat.length / questions.length) * 100 >= FLAT_SHARE) {
        checks.push({
            code: 'guessing', level: 'warning',
            title: 'The answers look like guessing',
            detail: `In ${flat.length} of the ${questions.length} questions the options were chosen about equally often (none by ${FLAT_TOP}% of the students or more). That is what happens when students cannot read or follow the paper and pick answers at random. Check how the test was given (language, time, instructions) before reading the scores as what students know.`
        });
    }

    // Blank answers, and whether they bunch up at the end of each section
    const cells = n * questions.length;
    const blanks = sheets.reduce((sum, s) => sum + questions.filter(q => !s.answers[q.code]).length, 0);
    const blankPct = (blanks / cells) * 100;
    if (blankPct >= BLANK_INFO) {
        let first = 0, last = 0, firstCells = 0, lastCells = 0;
        for (const subject of subjects) {
            const qs = questions.filter(q => q.subject === subject);
            const third = Math.max(1, Math.floor(qs.length / 3));
            for (const s of sheets) {
                qs.slice(0, third).forEach(q => { firstCells++; if (!s.answers[q.code]) first++; });
                qs.slice(-third).forEach(q => { lastCells++; if (!s.answers[q.code]) last++; });
            }
        }
        const atEnd = lastCells && firstCells && (last / lastCells) > 2 * (first / firstCells) && last / lastCells >= 0.2;
        const answered = cells - blanks;
        const right = sheets.reduce((sum, s) => sum + questions.filter(q => isRight(q, s.answers[q.code])).length, 0);
        checks.push({
            code: 'blanks', level: blankPct >= BLANK_WARNING ? 'warning' : 'info',
            title: `${pct(blankPct)} of the answers are blank`,
            detail: `${atEnd ? 'Most blanks are in the last questions of each section, so students may have run out of time, or the last pages were not typed in. ' : ''}Of the questions students did answer, ${pct((right / answered) * 100)} were right. Check that every page of the answer sheets was entered.`
        });
    }

    // Identical sheets. Students who get everything right have identical sheets too, so only
    // sheets that share the same wrong answers count: those are what copying leaves behind.
    const byPattern = new Map();
    for (const s of sheets) {
        if (questions.filter(q => s.answers[q.code]).length < MIN_ANSWERS) continue;
        const wrong = questions.filter(q => s.answers[q.code] && !isRight(q, s.answers[q.code])).length;
        if (wrong < Math.max(MIN_SHARED_WRONG, questions.length / 10)) continue;
        const key = questions.map(q => s.answers[q.code] || '-').join('');
        if (!byPattern.has(key)) byPattern.set(key, []);
        byPattern.get(key).push(s);
    }
    const groups = [...byPattern.values()].filter(g => g.length >= 2);
    if (groups.length) {
        const count = groups.reduce((sum, g) => sum + g.length, 0);
        checks.push({
            code: 'duplicates', level: 'warning',
            title: `${count} answer sheets are exact copies of another sheet`,
            detail: 'These students gave exactly the same answers to every question, including the same wrong answers, which is very unlikely by chance. It can mean copying in the exam, or a row copied while typing. Check these students\' papers.',
            items: groups.map(g => `Roll ${g.map(s => s.roll + (s.klass ? ` (${s.klass})` : '')).join(', ')}`)
        });
    }

    // Sheets that are (nearly) all one letter, when that letter is not the right answer to most questions
    const keyShare = (o) => questions.filter(q => q.correct.includes(o)).length / questions.length * 100;
    const oneLetter = sheets.filter(s => {
        const given = questions.map(q => s.answers[q.code]).filter(Boolean);
        if (given.length < MIN_ANSWERS) return false;
        const top = options.reduce((a, b) => (given.filter(x => x === b).length > given.filter(x => x === a).length ? b : a));
        return given.filter(a => a === top).length / given.length * 100 >= ONE_LETTER && keyShare(top) < 50;
    });
    if (oneLetter.length) {
        checks.push({
            code: 'one_letter', level: 'warning',
            title: `${plural(oneLetter.length, 'sheet is', 'sheets are')} nearly all the same letter`,
            detail: `${ONE_LETTER}% or more of the answers on ${oneLetter.length === 1 ? 'this sheet' : 'these sheets'} are the same option. The student may have marked one letter throughout, or a cell was filled down while typing.`,
            items: [`Roll ${oneLetter.map(s => s.roll + (s.klass ? ` (${s.klass})` : '')).join(', ')}`]
        });
    }

    // Below what guessing would give: compare the answered questions with the chance rate
    const answeredCells = cells - blanks;
    if (answeredCells > 0) {
        const right = sheets.reduce((sum, s) => sum + questions.filter(q => isRight(q, s.answers[q.code])).length, 0);
        const p = right / answeredCells;
        const c = chance / 100;
        const z = (p - c) / Math.sqrt((c * (1 - c)) / answeredCells);
        if (z <= Z_BELOW) {
            checks.push({
                code: 'below_chance', level: 'warning',
                title: 'Scores are below what guessing alone would give',
                detail: `Students got ${pct(p * 100)} of their answers right; picking at random would give about ${pct(chance)}. Scoring this far below guessing is very unlikely by chance. It happens when many students choose the same wrong answers (a shared misunderstanding), or when the key or the answer sheet does not match the paper. ${checks.some(x => x.code === 'shifted' || x.code === 'majority_wrong') ? 'See the other checks above.' : 'Check a few rows against the papers.'}`
            });
        }
    }

    // Warnings first
    return checks.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warning' ? -1 : 1));
}

module.exports = { dataChecks };
