// "Before you approve": signs that the data, not the students, explains the scores
// (answers typed in the wrong column, a key for another version of the paper, guessing,
// unfinished papers, copied sheets). Worked out by the server; see backend/data-checks.js.
function DataChecks({ checks, compact = false }) {
    if (!checks || checks.length === 0) return null;
    const warnings = checks.filter(c => c.level === 'warning').length;
    return (
        <section className={`data-checks ${compact ? 'compact' : ''}`} aria-label="Data checks">
            <div className="data-checks-head">
                <strong>{warnings ? 'Check the data before approving' : 'Worth a look before approving'}</strong>
                <span className="small muted">
                    {warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}. ` : ''}Low scores can come from the data rather than the students.
                </span>
            </div>
            <ul>
                {checks.map(c => (
                    <li key={c.code} className={`data-check level-${c.level}`}>
                        <div className="data-check-title">{c.title}</div>
                        <div className="data-check-detail">{c.detail}</div>
                        {c.items?.length > 0 && (
                            <details>
                                <summary>Show {c.items.length === 1 ? 'the detail' : `the ${c.items.length} details`}</summary>
                                <ul className="data-check-items">
                                    {c.items.map((item, i) => <li key={i}>{item}</li>)}
                                </ul>
                            </details>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}

export default DataChecks;
