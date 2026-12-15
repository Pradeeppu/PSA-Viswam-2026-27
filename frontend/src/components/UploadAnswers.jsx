import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api, { downloadTemplate, errorMessage } from '../lib/api';
import Alert from './Alert';
import { DownloadIcon, SheetIcon, TrashIcon, UploadIcon } from './Icons';

const isExcelName = (name) => /\.(xlsx|xls)$/i.test(name || '');

const STATUS_LABELS = {
    PENDING: 'waiting for approval',
    APPROVED: 'approved, not emailed',
    COMPLETED: 'delivered'
};

// The academic year (April to March) of today, e.g. Dec 2026 → "2026-27"
function currentAcademicYear(date = new Date()) {
    const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const gradesText = (t) => (t.grades && t.grades.length > 1 ? ` (grades ${t.grades.join(', ')})`
    : t.grades && t.grades.length ? ` (grade ${t.grades[0]})` : (t.class_name ? ` (class ${t.class_name})` : ''));

let nextId = 1;

// NSF staff upload the schools' answer sheets here (schools do not upload). The file name says
// which school and test each one is for: "<Assessment name>_<School code>_<Academic year>.xlsx".
function UploadAnswers() {
    const [params] = useSearchParams();
    const [tests, setTests] = useState(null); // null while loading
    // The Delivery status page links here with ?school=...&key=...
    const [sheetTest, setSheetTest] = useState(params.get('key') || '');
    const forSchool = params.get('school') || '';
    const [items, setItems] = useState([]);
    const [uploading, setUploading] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [message, setMessage] = useState(null);
    const fileInput = useRef(null);
    const year = currentAcademicYear();

    useEffect(() => {
        api.get('/answer-keys')
            .then(({ data }) => {
                const keys = data.answer_keys || [];
                setTests(keys);
                if (keys.length === 1 && !params.get('key')) setSheetTest(String(keys[0].key_id));
            })
            .catch(() => setTests([]));
    }, []);

    const test = tests?.find(t => String(t.key_id) === sheetTest);
    const exampleName = `${test ? test.name : 'Sodhana 1'}_${forSchool || 'SCH001'}_${year}.xlsx`;

    const update = (id, changes) => setItems(list => list.map(it => (it.id === id ? { ...it, ...changes } : it)));

    // Each file is checked as soon as it is chosen, so problems show before anything is uploaded
    const addFiles = (fileList) => {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        setMessage(null);
        const added = files.map(file => ({ id: nextId++, file, state: isExcelName(file.name) ? 'checking' : 'blocked', info: null, errors: isExcelName(file.name) ? [] : ['This is not an Excel file (.xlsx or .xls).'] }));
        setItems(list => [...list.filter(it => it.state !== 'done'), ...added]);
        for (const it of added.filter(a => a.state === 'checking')) {
            api.get('/upload/detect', { params: { file_name: it.file.name } })
                .then(({ data }) => update(it.id, { info: data, errors: data.errors, state: data.errors.length ? 'blocked' : 'ready' }))
                .catch((error) => update(it.id, { state: 'blocked', errors: [errorMessage(error, 'Could not check this file name.').text] }));
        }
    };

    const handleDrop = (e) => {
        e.preventDefault();
        setDragOver(false);
        addFiles(e.dataTransfer.files);
    };

    const handleTemplate = async () => {
        if (!test) return;
        setDownloading(true);
        try {
            // Opened from Delivery status for one school, the blank sheet already has the right name
            const name = forSchool ? `${test.name}_${forSchool}_${year}.xlsx` : `${test.name} - answer sheet.xlsx`;
            await downloadTemplate(`/answer-keys/${test.key_id}/template`, name);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not download the answer sheet.') });
        } finally {
            setDownloading(false);
        }
    };

    const ready = items.filter(it => it.state === 'ready');

    // One file at a time, so each gets its own result
    const handleUpload = async () => {
        if (!ready.length) return;
        setUploading(true);
        setMessage(null);
        let done = 0;
        for (const it of ready) {
            update(it.id, { state: 'uploading', progress: 0 });
            const formData = new FormData();
            formData.append('file', it.file);
            try {
                const { data } = await api.post('/upload', formData, {
                    onUploadProgress: (e) => e.total && update(it.id, { progress: Math.round((e.loaded / e.total) * 100) })
                });
                update(it.id, { state: 'done', result: data });
                done++;
            } catch (error) {
                const msg = errorMessage(error, 'Upload failed. Please try again.');
                update(it.id, { state: 'failed', errors: [msg.text, ...(msg.details || [])] });
            }
        }
        setUploading(false);
        if (done) {
            setMessage({
                type: done === ready.length ? 'success' : 'warning',
                text: <>
                    Uploaded {done} of {ready.length} file{ready.length === 1 ? '' : 's'}.{' '}
                    Preview and approve {done === 1 ? 'it' : 'them'} on <Link to="/admin">Review uploads</Link> to email the report cards to the principals.
                </>
            });
        }
        if (fileInput.current) fileInput.current.value = '';
    };

    const remove = (id) => setItems(list => list.filter(it => it.id !== id));

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Upload student answers</h1>
                    <p>Drop the filled answer sheets here, one or many at a time. Each file's name says which school and test it is for, so there is nothing to choose. The answers are marked against the test's answer key.</p>
                </div>
            </div>

            <div className="card">
                <ol className="steps mb-2">
                    <li><strong>Download the answer sheet</strong>one per test, below</li>
                    <li><strong>Fill it in and name it</strong>Assessment name_School code_Year.xlsx</li>
                    <li><strong>Upload it</strong>the school and test are read from the name</li>
                    <li><strong>Approve it</strong>the principal gets the report card by email</li>
                </ol>

                <Alert message={message} />

                {tests && tests.length === 0 ? (
                    <div className="alert alert-info">
                        No tests yet. Add an answer key on the <Link to="/keys">Answer keys</Link> page first.
                    </div>
                ) : (
                    <>
                        <div className="file-name-rule">
                            <div>
                                <div className="file-name-label">Name each file</div>
                                <code className="file-name-format">Assessment name_School code_Academic year.xlsx</code>
                                <div className="hint">
                                    For example <code>{exampleName}</code>. The assessment name is the test's name on the Answer keys page;
                                    the school code is the school's ID or UDISE code.
                                </div>
                            </div>
                            <div className="file-name-sheet">
                                <label htmlFor="test-select">Blank answer sheet</label>
                                <div className="inline-controls">
                                    <select id="test-select" value={sheetTest} onChange={(e) => setSheetTest(e.target.value)} disabled={!tests}>
                                        <option value="">{tests ? 'Choose the test' : 'Loading tests…'}</option>
                                        {(tests || []).map(t => (
                                            <option key={t.key_id} value={t.key_id}>{t.name}{gradesText(t)}</option>
                                        ))}
                                    </select>
                                    <button className="btn btn-secondary" onClick={handleTemplate} disabled={!test || downloading}>
                                        {downloading ? <span className="spinner"></span> : <DownloadIcon className="btn-icon" />}
                                        Download
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div
                            className={`upload-area ${dragOver ? 'drag-over' : ''}`}
                            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                            onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
                            onDrop={handleDrop}
                            onClick={() => !uploading && fileInput.current?.click()}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
                        >
                            <UploadIcon className="upload-icon" />
                            <h3>Drop the filled answer sheets here, or click to choose them</h3>
                            <p className="small">.xlsx or .xls, up to 10 MB each</p>
                            <input
                                ref={fileInput}
                                type="file"
                                accept=".xlsx,.xls"
                                multiple
                                onChange={(e) => addFiles(e.target.files)}
                                style={{ display: 'none' }}
                                disabled={uploading}
                            />
                        </div>

                        {items.length > 0 && (
                            <div className="table-container mt-1">
                                <table className="upload-files">
                                    <thead>
                                        <tr>
                                            <th>File</th>
                                            <th>School</th>
                                            <th>Test</th>
                                            <th>Year</th>
                                            <th>Result</th>
                                            <th aria-label="Remove"></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {items.map(it => <FileRow key={it.id} item={it} onRemove={remove} busy={uploading} />)}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        <button
                            className="btn btn-primary mt-1"
                            onClick={handleUpload}
                            disabled={uploading || !ready.length}
                        >
                            {uploading
                                ? <><span className="spinner"></span> Uploading and marking…</>
                                : <><UploadIcon className="btn-icon" /> {ready.length > 1 ? `Upload ${ready.length} files` : 'Upload answers'}</>}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

// One chosen file: what its name says, and what happened to it
function FileRow({ item, onRemove, busy }) {
    const { file, state, info, errors = [], result, progress } = item;
    const school = info?.school;
    const test = info?.test;
    const earlier = info?.earlier || [];
    const warnings = result?.warnings || [];
    const checks = (result?.data_checks || []).filter(c => c.level === 'warning');

    return (
        <tr className={`upload-file state-${state}`}>
            <td>
                <span className="file-chip"><SheetIcon className="btn-icon" /> <span className="truncate" title={file.name}>{file.name}</span></span>
            </td>
            <td>
                {school
                    ? <>{school.school_name}<div className="cell-sub">{school.school_id} · report goes to {school.principal_email}</div></>
                    : <span className="muted">{info?.school_code || '—'}</span>}
            </td>
            <td>
                {test
                    ? <>{test.name}<div className="cell-sub">{test.question_count} questions{gradesText(test)}</div></>
                    : <span className="muted">{info?.assessment || '—'}</span>}
            </td>
            <td className="nowrap">{info?.academic_year || <span className="muted">—</span>}</td>
            <td className="upload-result">
                {state === 'checking' && <span className="muted"><span className="spinner"></span> Checking…</span>}
                {state === 'ready' && (
                    <>
                        <span className="cell-sub tone-ok">Ready to upload</span>
                        {earlier.length > 0 && (
                            <div className="cell-sub tone-warn">
                                Already uploaded for this school and test: {earlier.map(u => `#${u.upload_id} (${STATUS_LABELS[u.status] || u.status.toLowerCase()})`).join(', ')}
                            </div>
                        )}
                    </>
                )}
                {state === 'uploading' && <span className="muted"><span className="spinner"></span> {progress < 100 ? `Uploading… ${progress || 0}%` : 'Marking…'}</span>}
                {state === 'done' && (
                    <>
                        <span className="cell-sub tone-ok">Uploaded {result.total_students} students (#{result.upload_id})</span>
                        {(warnings.length > 0 || checks.length > 0) && (
                            <details className="cell-sub tone-warn">
                                <summary>{[warnings.length && `${warnings.length} to check`, checks.length && `${checks.length} data warning${checks.length === 1 ? '' : 's'}`].filter(Boolean).join(', ')}</summary>
                                <ul>
                                    {warnings.map((w, i) => <li key={`w${i}`}>{w}</li>)}
                                    {checks.map(c => <li key={c.code}>{c.title}</li>)}
                                </ul>
                            </details>
                        )}
                    </>
                )}
                {(state === 'blocked' || state === 'failed') && (
                    <ul className="upload-errors">
                        {errors.map((e, i) => <li key={i}>{e}</li>)}
                    </ul>
                )}
            </td>
            <td>
                {state !== 'uploading' && state !== 'done' && (
                    <button className="btn btn-outline-danger btn-sm btn-square" onClick={() => onRemove(item.id)} disabled={busy} aria-label={`Remove ${file.name}`} title="Remove from the list">
                        <TrashIcon className="btn-icon" />
                    </button>
                )}
            </td>
        </tr>
    );
}

export default UploadAnswers;
