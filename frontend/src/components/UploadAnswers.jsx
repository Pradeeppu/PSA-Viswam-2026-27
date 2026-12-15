import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api, { downloadTemplate, errorMessage } from '../lib/api';
import Alert from './Alert';
import DataChecks from './DataChecks';
import { DownloadIcon, InboxIcon, SheetIcon, UploadIcon } from './Icons';

const isExcelName = (name) => /\.(xlsx|xls)$/i.test(name || '');

const STATUS_LABELS = {
    PENDING: 'Waiting for approval',
    APPROVED: 'Approved, not emailed',
    REJECTED: 'Rejected',
    COMPLETED: 'Delivered'
};

const STATUS_BADGES = {
    PENDING: 'badge-pending',
    APPROVED: 'badge-approved',
    REJECTED: 'badge-rejected',
    COMPLETED: 'badge-completed'
};

const formatDate = (value) => (value ? new Date(value).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
}) : '');

// NSF staff upload each school's answer sheet here (schools do not upload)
function UploadAnswers() {
    const [params] = useSearchParams();
    const [schools, setSchools] = useState([]);
    const [tests, setTests] = useState(null); // null while loading
    // The Delivery status page links here with ?school=...&key=...
    const [selectedSchool, setSelectedSchool] = useState(params.get('school') || '');
    const [selectedTest, setSelectedTest] = useState(params.get('key') || '');
    const [file, setFile] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [downloading, setDownloading] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [message, setMessage] = useState(null);
    const [checks, setChecks] = useState([]);
    const [schoolUploads, setSchoolUploads] = useState([]);
    const fileInput = useRef(null);

    useEffect(() => {
        api.get('/schools')
            .then(({ data }) => setSchools(data.schools || []))
            .catch(() => setMessage({ type: 'error', text: 'Could not load the list of schools.' }));
        api.get('/answer-keys')
            .then(({ data }) => {
                const keys = data.answer_keys || [];
                setTests(keys);
                if (keys.length === 1 && !params.get('key')) setSelectedTest(String(keys[0].key_id));
            })
            .catch(() => setTests([]));
    }, []);

    useEffect(() => {
        if (selectedSchool) fetchSchoolUploads(selectedSchool);
        else setSchoolUploads([]);
    }, [selectedSchool]);

    const fetchSchoolUploads = async (schoolId) => {
        try {
            const { data } = await api.get('/uploads');
            setSchoolUploads(data.uploads.filter(u => u.school_id === schoolId));
        } catch (error) {
            console.error('Error fetching uploads:', error);
        }
    };

    const test = tests?.find(t => String(t.key_id) === selectedTest);
    const school = schools.find(s => s.school_id === selectedSchool);

    const chooseFile = (selectedFile) => {
        if (!selectedFile) return;
        if (isExcelName(selectedFile.name)) {
            setFile(selectedFile);
            setMessage(null);
        } else {
            setFile(null);
            setMessage({ type: 'error', text: 'Please choose an Excel file (.xlsx or .xls).' });
        }
    };

    const handleDrop = (e) => {
        e.preventDefault();
        setDragOver(false);
        chooseFile(e.dataTransfer.files[0]);
    };

    const handleTemplate = async () => {
        if (!test) return;
        setDownloading(true);
        try {
            await downloadTemplate(`/answer-keys/${test.key_id}/template`, `${test.name} - answer sheet.xlsx`);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not download the answer sheet.') });
        } finally {
            setDownloading(false);
        }
    };

    const handleUpload = async () => {
        if (!school) return setMessage({ type: 'error', text: 'Please choose the school first.' });
        if (!test) return setMessage({ type: 'error', text: 'Please choose the test first.' });
        if (!file) return setMessage({ type: 'error', text: 'Please choose the file to upload.' });

        setUploading(true);
        setProgress(0);
        setMessage(null);
        setChecks([]);

        const formData = new FormData();
        formData.append('file', file);
        formData.append('key_id', String(test.key_id));
        formData.append('school_id', school.school_id);

        try {
            const { data } = await api.post('/upload', formData, {
                onUploadProgress: (e) => e.total && setProgress(Math.round((e.loaded / e.total) * 100))
            });
            const warnings = data.warnings || [];
            setMessage({
                type: warnings.length ? 'warning' : 'success',
                text: <>
                    Uploaded {data.total_students} students for {school.school_name} ({test.name}).{' '}
                    Preview and approve it on <Link to="/admin">Review uploads</Link> to email the report card to the principal.
                    {warnings.length ? ' Please check:' : ''}
                </>,
                details: warnings
            });
            setChecks(data.data_checks || []);
            setFile(null);
            if (fileInput.current) fileInput.current.value = '';
            fetchSchoolUploads(school.school_id);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Upload failed. Please try again.') });
        } finally {
            setUploading(false);
        }
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Upload student answers</h1>
                    <p>Choose the school and the test, enter each student's chosen options in the answer sheet (for a test of several grades, on the sheet of their grade), and upload it. The answers are marked against the test's answer key.</p>
                </div>
            </div>

            <div className="card">
                <ol className="steps mb-2">
                    <li><strong>Choose school and test</strong>and download the answer sheet</li>
                    <li><strong>Fill it in</strong>one row per student, A/B/C/D per question</li>
                    <li><strong>Upload it</strong>problems are listed row by row</li>
                    <li><strong>Approve it</strong>the principal gets the report card by email</li>
                </ol>

                <Alert message={message} />
                <DataChecks checks={checks} compact />

                {tests && tests.length === 0 ? (
                    <div className="alert alert-info">
                        No tests yet. Add an answer key on the <Link to="/keys">Answer keys</Link> page first.
                    </div>
                ) : (
                    <>
                        <div className="grid-2">
                            <div className="form-group">
                                <label htmlFor="school-select">School</label>
                                <select id="school-select" value={selectedSchool} onChange={(e) => setSelectedSchool(e.target.value)} disabled={uploading}>
                                    <option value="">Choose a school</option>
                                    {schools.map(s => (
                                        <option key={s.school_id} value={s.school_id}>
                                            {s.school_name} ({s.school_id})
                                        </option>
                                    ))}
                                </select>
                                <div className="hint">
                                    {school
                                        ? <>Report card goes to {school.principal_email}</>
                                        : <>Not in the list? Add it on <Link to="/status">Delivery status</Link>.</>}
                                </div>
                            </div>
                            <div className="form-group">
                                <label htmlFor="test-select">Test</label>
                                <select id="test-select" value={selectedTest} onChange={(e) => setSelectedTest(e.target.value)} disabled={uploading || !tests}>
                                    <option value="">{tests ? 'Choose the test' : 'Loading tests…'}</option>
                                    {(tests || []).map(t => (
                                        <option key={t.key_id} value={t.key_id}>
                                            {t.name}{t.grades && t.grades.length > 1 ? ` (grades ${t.grades.join(', ')})` : (t.grades && t.grades.length ? ` (grade ${t.grades[0]})` : (t.class_name ? ` (class ${t.class_name})` : ''))}
                                        </option>
                                    ))}
                                </select>
                                {test && (
                                    <div className="hint">
                                        {test.question_count} questions · {test.subjects.join(', ')}
                                    </div>
                                )}
                            </div>
                            <div className="form-group" style={{ alignSelf: 'start' }}>
                                <label>Answer sheet</label>
                                <button className="btn btn-secondary" onClick={handleTemplate} disabled={!test || downloading}>
                                    {downloading ? <span className="spinner"></span> : <DownloadIcon className="btn-icon" />}
                                    Download answer sheet
                                </button>
                            </div>
                        </div>

                        <div
                            className={`upload-area ${dragOver ? 'drag-over' : ''} ${file ? 'has-file' : ''}`}
                            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                            onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
                            onDrop={handleDrop}
                            onClick={() => !uploading && fileInput.current?.click()}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
                        >
                            {file ? (
                                <>
                                    <span className="file-chip"><SheetIcon className="btn-icon" /> {file.name}</span>
                                    <p className="small mt-1">{(file.size / 1024).toFixed(1)} KB · click to choose a different file</p>
                                </>
                            ) : (
                                <>
                                    <UploadIcon className="upload-icon" />
                                    <h3>Drop the filled answer sheet here, or click to choose it</h3>
                                    <p className="small">.xlsx or .xls, up to 10 MB</p>
                                </>
                            )}
                            <input
                                ref={fileInput}
                                type="file"
                                accept=".xlsx,.xls"
                                onChange={(e) => chooseFile(e.target.files[0])}
                                style={{ display: 'none' }}
                                disabled={uploading}
                            />
                        </div>

                        {uploading && (
                            <div className="progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                                <div className="progress-bar" style={{ width: `${Math.max(progress, 8)}%` }} />
                            </div>
                        )}

                        <button
                            className="btn btn-primary mt-1"
                            onClick={handleUpload}
                            disabled={uploading || !file || !school || !test}
                        >
                            {uploading
                                ? <><span className="spinner"></span> {progress < 100 ? `Uploading… ${progress}%` : 'Marking the answers…'}</>
                                : <><UploadIcon className="btn-icon" /> Upload answers</>}
                        </button>
                    </>
                )}
            </div>

            {school && (
                <div className="card">
                    <div className="card-header">
                        <h2 className="card-title">Earlier uploads for {school.school_name}</h2>
                    </div>

                    {schoolUploads.length === 0 ? (
                        <div className="empty-state">
                            <InboxIcon />
                            <div>Nothing uploaded for this school yet.</div>
                        </div>
                    ) : (
                        <div className="table-container">
                            <table className="rows-animate">
                                <thead>
                                    <tr>
                                        <th>No.</th>
                                        <th>Test</th>
                                        <th>File</th>
                                        <th className="num">Students</th>
                                        <th>Status</th>
                                        <th>Uploaded</th>
                                        <th>Delivered</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {schoolUploads.map((upload, i) => (
                                        <tr key={upload.upload_id} style={{ '--i': i }}>
                                            <td>{upload.upload_id}</td>
                                            <td>{upload.key_name || <span className="muted">Scores file</span>}</td>
                                            <td><span className="truncate" title={upload.file_name}>{upload.file_name}</span></td>
                                            <td className="num">{upload.total_students}</td>
                                            <td>
                                                <span className={`badge ${STATUS_BADGES[upload.status] || 'badge-muted'}`}>
                                                    {STATUS_LABELS[upload.status] || upload.status}
                                                </span>
                                                {upload.status === 'REJECTED' && upload.notes && <div className="cell-sub">{upload.notes}</div>}
                                            </td>
                                            <td className="small nowrap">{formatDate(upload.uploaded_at)}</td>
                                            <td className="small nowrap">{formatDate(upload.delivered_at) || <span className="muted">—</span>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default UploadAnswers;
