import { Fragment, useEffect, useRef, useState } from 'react';
import api, { downloadTemplate, errorMessage } from '../lib/api';
import Alert from './Alert';
import { DownloadIcon, KeyIcon, SheetIcon, UploadIcon } from './Icons';

const isExcelName = (name) => /\.(xlsx|xls)$/i.test(name || '');

// NSF admins add one answer key per test, then pick the test when they upload a school's answers.
function AnswerKeys() {
    const [keys, setKeys] = useState(null); // null while loading
    const [message, setMessage] = useState(null);
    const [name, setName] = useState('');
    const [className, setClassName] = useState('');
    const [file, setFile] = useState(null);
    const [dragOver, setDragOver] = useState(false);
    const [saving, setSaving] = useState(false);
    const [openId, setOpenId] = useState(null);
    const [busy, setBusy] = useState(null);
    const fileInput = useRef(null);

    const load = async () => {
        try {
            const { data } = await api.get('/answer-keys');
            setKeys(data.answer_keys || []);
        } catch (error) {
            setKeys([]);
            setMessage({ type: 'error', ...errorMessage(error, 'Could not load the answer keys.') });
        }
    };

    useEffect(() => { load(); }, []);

    const chooseFile = (f) => {
        if (!f) return;
        if (isExcelName(f.name)) {
            setFile(f);
            setMessage(null);
        } else {
            setMessage({ type: 'error', text: 'Please choose an Excel file (.xlsx or .xls).' });
        }
    };

    const download = async (path, fallback, id) => {
        setBusy(id);
        try {
            await downloadTemplate(path, fallback);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not download the file.') });
        } finally {
            setBusy(null);
        }
    };

    const save = async (e) => {
        e.preventDefault();
        if (!file) return setMessage({ type: 'error', text: 'Please choose the answer key file.' });
        setSaving(true);
        setMessage(null);
        const form = new FormData();
        form.append('file', file);
        form.append('name', name.trim());
        form.append('class_name', className.trim());
        try {
            const { data } = await api.post('/answer-keys', form);
            const k = data.answer_key;
            const perSubject = k.subjects.map(sub => `${sub} ${k.questions.filter(q => q.subject === sub).length}`).join(', ');
            const warnings = data.warnings || [];
            setMessage({
                type: warnings.length ? 'warning' : 'success',
                text: `Saved "${k.name}": ${k.question_count} questions (${perSubject}). You can now choose it on the Upload page.`,
                details: warnings
            });
            setName('');
            setClassName('');
            setFile(null);
            if (fileInput.current) fileInput.current.value = '';
            await load();
            setOpenId(k.key_id);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'The answer key could not be saved.') });
        } finally {
            setSaving(false);
        }
    };

    const remove = async (k) => {
        if (!confirm(`Delete the answer key "${k.name}"? It will no longer be offered on the Upload page.`)) return;
        setBusy(`del-${k.key_id}`);
        try {
            await api.delete(`/answer-keys/${k.key_id}`);
            setMessage({ type: 'success', text: `Deleted "${k.name}".` });
            load();
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not delete the answer key.') });
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Answer keys</h1>
                    <p>One answer key per test: 60 questions, 20 each for Math, Science and English. Students' chosen options are marked against it.</p>
                </div>
                <button
                    className="btn btn-secondary"
                    onClick={() => download('/templates/answer-key', 'NSF answer key template.xlsx', 'key-template')}
                    disabled={busy === 'key-template'}
                >
                    {busy === 'key-template' ? <span className="spinner"></span> : <DownloadIcon className="btn-icon" />}
                    Answer key template
                </button>
            </div>

            <div className="card">
                <div className="card-header">
                    <h2 className="card-title">Add a test</h2>
                    <p>Fill in the answer key template (question ID, subject, learning outcome, correct option and marks), then upload it here. Each grade has its own sheet (Grade 6, Grade 7, Grade 8), so one key holds the papers of all three.</p>
                </div>

                <Alert message={message} />

                <form onSubmit={save}>
                    <div className="grid-2">
                        <div className="form-group">
                            <label htmlFor="key-name">Test name</label>
                            <input id="key-name" type="text" value={name} onChange={(e) => setName(e.target.value)}
                                placeholder="e.g. Grade 7 baseline 2026" maxLength={100} required disabled={saving} />
                        </div>
                        <div className="form-group">
                            <label htmlFor="key-class">Grade (optional: leave empty when the key has a sheet per grade)</label>
                            <input id="key-class" type="text" value={className} onChange={(e) => setClassName(e.target.value)}
                                placeholder="e.g. 7" maxLength={30} disabled={saving} />
                        </div>
                    </div>

                    <div
                        className={`upload-area ${dragOver ? 'drag-over' : ''} ${file ? 'has-file' : ''}`}
                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                        onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
                        onDrop={(e) => { e.preventDefault(); setDragOver(false); chooseFile(e.dataTransfer.files[0]); }}
                        onClick={() => !saving && fileInput.current?.click()}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
                    >
                        {file ? (
                            <>
                                <span className="file-chip"><SheetIcon className="btn-icon" /> {file.name}</span>
                                <p className="small mt-1">Click to choose a different file</p>
                            </>
                        ) : (
                            <>
                                <KeyIcon className="upload-icon" />
                                <h3>Drop the filled answer key here, or click to choose it</h3>
                                <p className="small">.xlsx or .xls</p>
                            </>
                        )}
                        <input ref={fileInput} type="file" accept=".xlsx,.xls" style={{ display: 'none' }}
                            onChange={(e) => chooseFile(e.target.files[0])} disabled={saving} />
                    </div>

                    <button type="submit" className="btn btn-primary mt-1" disabled={saving || !file || !name.trim()}>
                        {saving ? <><span className="spinner"></span> Checking the key…</> : <><UploadIcon className="btn-icon" /> Save answer key</>}
                    </button>
                </form>
            </div>

            <div className="card">
                <div className="card-header">
                    <h2 className="card-title">Tests</h2>
                </div>

                {keys === null ? (
                    <div className="flex flex-col gap-xs">
                        <div className="skeleton" style={{ width: '60%' }} />
                        <div className="skeleton" style={{ width: '80%' }} />
                        <div className="skeleton" style={{ width: '45%' }} />
                    </div>
                ) : keys.length === 0 ? (
                    <div className="empty-state">
                        <KeyIcon />
                        <div>No answer keys yet. Download the template above to make the first one.</div>
                    </div>
                ) : (
                    <div className="table-container">
                        <table className="rows-animate">
                            <thead>
                                <tr>
                                    <th>Test</th>
                                    <th>Grades</th>
                                    <th>Questions</th>
                                    <th>Subjects</th>
                                    <th>Added</th>
                                    <th>Uploads</th>
                                    <th>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {keys.map((k, i) => (
                                    <Fragment key={k.key_id}>
                                        <tr style={{ '--i': i }}>
                                            <td><strong>{k.name}</strong></td>
                                            <td>{k.grades && k.grades.length ? k.grades.join(', ') : (k.class_name || <span className="muted">—</span>)}</td>
                                            <td>{k.question_count}</td>
                                            <td>{k.subjects.map(s => <span className="chip" key={s}>{s}</span>)}</td>
                                            <td className="small">
                                                {new Date(k.uploaded_at).toLocaleDateString()}
                                                <div className="muted">{k.uploaded_by}</div>
                                            </td>
                                            <td>{k.upload_count}</td>
                                            <td>
                                                <div className="flex flex-wrap" style={{ gap: '0.4rem' }}>
                                                    <button className="btn btn-secondary btn-sm" onClick={() => setOpenId(openId === k.key_id ? null : k.key_id)}
                                                        aria-expanded={openId === k.key_id}>
                                                        {openId === k.key_id ? 'Hide answers' : 'View answers'}
                                                    </button>
                                                    <button className="btn btn-secondary btn-sm" disabled={busy === k.key_id}
                                                        onClick={() => download(`/answer-keys/${k.key_id}/template`, `${k.name} - answer sheet.xlsx`, k.key_id)}>
                                                        {busy === k.key_id ? <span className="spinner"></span> : <DownloadIcon className="btn-icon" />}
                                                        Answer sheet
                                                    </button>
                                                    <button className="btn btn-outline-danger btn-sm" onClick={() => remove(k)}
                                                        disabled={k.upload_count > 0 || busy === `del-${k.key_id}`}
                                                        title={k.upload_count > 0 ? 'Used by uploads: delete those first' : ''}>
                                                        Delete
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                        {openId === k.key_id && (
                                            <tr>
                                                <td colSpan={7} style={{ background: 'var(--surface-muted)' }}>
                                                    <div className="table-container" style={{ animation: 'drop 240ms var(--ease) both' }}>
                                                        <table>
                                                            <thead>
                                                                <tr>{k.questions.some(q => q.grade) && <th>Grade</th>}<th>Question</th><th>Subject</th><th>Learning outcome</th><th>Correct</th><th>Marks</th></tr>
                                                            </thead>
                                                            <tbody>
                                                                {k.questions.map(q => (
                                                                    <tr key={`${q.grade || ''}-${q.code}`}>
                                                                        {k.questions.some(x => x.grade) && <td>{q.grade}</td>}
                                                                        <td><strong>{q.code}</strong></td>
                                                                        <td>{q.subject}</td>
                                                                        <td className="small">{q.skill}</td>
                                                                        <td>
                                                                            <span className="flex" style={{ gap: '0.25rem' }}>
                                                                                {q.correct.map(o => <span className="option" key={o}>{o}</span>)}
                                                                            </span>
                                                                        </td>
                                                                        <td>{q.marks}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

export default AnswerKeys;
