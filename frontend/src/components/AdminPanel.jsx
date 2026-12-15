import { useState, useEffect, useRef } from 'react';
import api, { downloadReport, downloadGuide, errorMessage } from '../lib/api';
import Alert from './Alert';
import DataChecks from './DataChecks';
import { InboxIcon, DownloadIcon, TrashIcon, RetryIcon, ChevronIcon, EyeIcon } from './Icons';
import useCountUp from '../lib/useCountUp';

// A summary number that counts up when it changes; clicking it filters the table
function Stat({ value, label, kind, filter, active, onSelect }) {
    const shown = useCountUp(value);
    return (
        <button type="button" className={`stat stat-${kind} ${active ? 'selected' : ''}`} onClick={() => onSelect(filter)} aria-pressed={active}>
            <div className="stat-value">{shown}</div>
            <div className="stat-label">{label}</div>
        </button>
    );
}

// The line under an approved upload's status, from its email_status
const EMAIL_NOTES = {
    SENT: { text: 'Report emailed', tone: 'ok' },
    FAILED: { text: 'Email failed', tone: 'bad' },
    SKIPPED: { text: 'Email is off, not sent', tone: 'warn' },
    NOT_SENT: { text: 'Email not sent yet', tone: 'warn' }
};

// "14 Dec 2026, 1:13 pm"
const formatDate = (value) => new Date(value).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
});

const STATUS_LABELS = {
    PENDING: 'Pending',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    COMPLETED: 'Delivered'
};

const FILTERS = ['ALL', 'PENDING', 'APPROVED', 'COMPLETED', 'REJECTED'];

// "% Score" from a marked upload, or the number of columns for a plain scores file
function scoreOf(student) {
    let data = {};
    try { data = JSON.parse(student.response_data || '{}'); } catch { /* shown as empty */ }
    // A blank answer sheet: the student was absent and has no score
    if (data['% Score'] === null) return <span className="muted small">Absent</span>;
    if (data['% Score'] !== undefined && data['% Score'] !== '') return `${data['% Score']}%`;
    return <span className="muted small">{Object.keys(data).length} columns</span>;
}

function AdminPanel() {
    const [uploads, setUploads] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedUpload, setSelectedUpload] = useState(null);
    const [students, setStudents] = useState([]);
    const [checks, setChecks] = useState([]);
    const [processing, setProcessing] = useState(false);
    // Upload currently being approved / emailed, to show progress on its row
    const [busyId, setBusyId] = useState(null);
    const [message, setMessage] = useState(null);
    const [filter, setFilter] = useState('ALL');
    const [selectedIds, setSelectedIds] = useState([]);

    useEffect(() => {
        fetchUploads();
        // Auto-refresh every 30 seconds
        const interval = setInterval(fetchUploads, 30000);
        return () => clearInterval(interval);
    }, []);

    const fetchUploads = async () => {
        try {
            const response = await api.get(`/uploads`);
            setUploads(response.data.uploads || []);
            setLoading(false);
        } catch (error) {
            console.error('Error fetching uploads:', error);
            setLoading(false);
        }
    };

    const viewUploadDetails = async (uploadId) => {
        try {
            const response = await api.get(`/upload/${uploadId}`);
            setSelectedUpload(response.data.upload);
            setStudents(response.data.students || []);
            setChecks(response.data.data_checks || []);
        } catch (error) {
            console.error('Error fetching upload details:', error);
            setMessage({ type: 'error', text: 'Failed to load upload details' });
        }
    };

    const closeDetails = () => {
        setSelectedUpload(null);
        setStudents([]);
        setChecks([]);
    };

    // The details panel closes with Escape, and puts focus on its Close button when it opens
    const closeButtonRef = useRef(null);
    const detailsOpen = Boolean(selectedUpload);
    useEffect(() => {
        if (!detailsOpen) return undefined;
        closeButtonRef.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') closeDetails(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [detailsOpen]);

    const handleApproval = async (uploadId, status) => {
        let notes = '';
        if (status === 'REJECTED') {
            const reason = prompt(`Reject upload #${uploadId}?\n\nReason (kept with the upload, for example "wrong school" or "Class 7-B missing"):`);
            if (reason === null) return;
            notes = reason;
        } else if (!confirm(`Approve upload #${uploadId}? This makes the school report card and emails it to the principal.`)) {
            return;
        }

        setProcessing(true);
        setBusyId(uploadId);
        setMessage(null);

        try {
            // The server records the logged-in admin as the reviewer
            let data;
            try {
                ({ data } = await api.post(`/approve-upload`, { upload_id: uploadId, status, notes }));
            } catch (error) {
                // Data warnings: approve only if the admin confirms the data is right
                const body = error.response?.data;
                if (body?.code !== 'DATA_WARNINGS') throw error;
                const list = (body.details || []).map(d => `- ${d}`).join('\n');
                if (!confirm(`Upload #${uploadId} has data warnings:\n${list}\n\nOpen the upload to read them. Approve anyway, because you have checked that the data is right?`)) {
                    viewUploadDetails(uploadId);
                    return;
                }
                ({ data } = await api.post(`/approve-upload`, { upload_id: uploadId, status, notes, accept_data_warnings: true }));
            }

            if (status === 'REJECTED') {
                setMessage({ type: 'success', text: `Upload #${uploadId} rejected. Upload a corrected file for the school when it is ready.` });
            } else if (data.warning) {
                setMessage({ type: 'warning', text: `Upload #${uploadId} approved and its report generated. ${data.warning}` });
            } else {
                setMessage({ type: 'success', text: `Upload #${uploadId} approved. The report card has been emailed to the principal.` });
            }

            fetchUploads();
            setSelectedUpload(null);
            setStudents([]);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Action failed. Please try again.') });
        } finally {
            setProcessing(false);
            setBusyId(null);
        }
    };

    const handleResendEmail = async (uploadId) => {
        setProcessing(true);
        setBusyId(uploadId);
        setMessage(null);
        try {
            const { data } = await api.post(`/upload/${uploadId}/resend-email`);
            setMessage(data.warning
                ? { type: 'warning', text: data.warning }
                : { type: 'success', text: `Report for upload #${uploadId} emailed to the principal.` });
            fetchUploads();
            if (selectedUpload?.upload_id === uploadId) viewUploadDetails(uploadId);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not resend the email.') });
        } finally {
            setProcessing(false);
            setBusyId(null);
        }
    };

    const handleDelete = async (uploadId) => {
        if (!confirm(`Delete upload #${uploadId}, its student data and its report? This cannot be undone.`)) {
            return;
        }

        setProcessing(true);
        setMessage(null);

        try {
            await api.delete(`/upload/${uploadId}`);

            setMessage({
                type: 'success',
                text: `Upload #${uploadId} deleted.`
            });

            fetchUploads();
            if (selectedUpload?.upload_id === uploadId) {
                setSelectedUpload(null);
                setStudents([]);
            }

        } catch (error) {
            setMessage({
                type: 'error',
                text: error.response?.data?.error || 'Delete failed. Please try again.'
            });
        } finally {
            setProcessing(false);
        }
    };

    // Makes the report card for an upload that is still waiting, and downloads it to check
    const handlePreview = async (uploadId) => {
        setBusyId(uploadId);
        setMessage(null);
        try {
            await api.post(`/upload/${uploadId}/preview`);
            await downloadReport(uploadId);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, `Could not make the report card for upload #${uploadId}.`) });
        } finally {
            setBusyId(null);
        }
    };

    const handleDownload = async (uploadId) => {
        try {
            await downloadReport(uploadId);
        } catch (error) {
            setMessage({ type: 'error', text: `Could not download the report for upload #${uploadId}.` });
        }
    };

    const handleGuide = async (uploadId) => {
        try {
            await downloadGuide(uploadId);
        } catch (error) {
            setMessage({ type: 'error', text: `Could not download the guide for upload #${uploadId}. Preview or approve the report card first.` });
        }
    };

    const getStatusBadge = (status) => {
        const badges = {
            'PENDING': 'badge-pending',
            'APPROVED': 'badge-approved',
            'REJECTED': 'badge-rejected',
            'COMPLETED': 'badge-completed'
        };
        return badges[status] || 'badge-pending';
    };

    const filteredUploads = uploads.filter(upload => {
        if (filter === 'ALL') return true;
        return upload.status === filter;
    });

    const stats = {
        total: uploads.length,
        pending: uploads.filter(u => u.status === 'PENDING').length,
        approved: uploads.filter(u => u.status === 'APPROVED').length,
        completed: uploads.filter(u => u.status === 'COMPLETED').length,
        rejected: uploads.filter(u => u.status === 'REJECTED').length
    };

    const handleSelectAll = (e) => {
        if (e.target.checked) {
            setSelectedIds(filteredUploads.map(u => u.upload_id));
        } else {
            setSelectedIds([]);
        }
    };

    const handleSelectOne = (uploadId) => {
        setSelectedIds(prev =>
            prev.includes(uploadId)
                ? prev.filter(id => id !== uploadId)
                : [...prev, uploadId]
        );
    };

    const handleBulkDelete = async () => {
        if (selectedIds.length === 0) return;

        if (!confirm(`Delete ${selectedIds.length} uploads, their student data and their reports? This cannot be undone.`)) {
            return;
        }

        setProcessing(true);
        setMessage(null);

        try {
            await api.post(`/uploads/bulk-delete`, {
                upload_ids: selectedIds
            });

            setMessage({
                type: 'success',
                text: `${selectedIds.length} uploads deleted.`
            });

            setSelectedIds([]);
            fetchUploads();

        } catch (error) {
            setMessage({
                type: 'error',
                text: error.response?.data?.error || 'Bulk delete failed. Please try again.'
            });
        } finally {
            setProcessing(false);
        }
    };

    if (loading) {
        return (
            <div className="container">
                <div className="card">
                    <div className="flex flex-col gap-xs">
                        <div className="skeleton" style={{ width: '40%' }} />
                        <div className="skeleton" style={{ width: '75%' }} />
                        <div className="skeleton" style={{ width: '60%' }} />
                    </div>
                </div>
            </div>
        );
    }

    const counts = { ALL: stats.total, PENDING: stats.pending, APPROVED: stats.approved, COMPLETED: stats.completed, REJECTED: stats.rejected };
    const small = 'btn-sm';

    // The buttons for one upload, the main action first. Used in the table and in the details panel.
    const actionsFor = (upload, { inPanel = false } = {}) => (
        <>
            {upload.status === 'PENDING' && (
                <>
                    <button className={`btn btn-success ${small}`} onClick={() => handleApproval(upload.upload_id, 'APPROVED')} disabled={processing}>
                        Approve
                    </button>
                    <button className={`btn btn-outline-danger ${small}`} onClick={() => handleApproval(upload.upload_id, 'REJECTED')} disabled={processing}>
                        Reject
                    </button>
                    {inPanel && <button
                        className={`btn btn-secondary ${small}`}
                        onClick={() => handlePreview(upload.upload_id)}
                        disabled={processing || busyId === upload.upload_id}
                        title="Make the report card and download it, to check it before approving"
                    >
                        {busyId === upload.upload_id ? <span className="spinner"></span> : <EyeIcon className="btn-icon" />} Preview report card
                    </button>}
                </>
            )}
            {upload.status === 'APPROVED' && upload.email_status !== 'SENT' && (
                <button className={`btn btn-primary ${small}`} onClick={() => handleResendEmail(upload.upload_id)} disabled={processing}>
                    <RetryIcon className="btn-icon" /> Retry email
                </button>
            )}
            {['APPROVED', 'COMPLETED'].includes(upload.status) && (
                <button className={`btn btn-secondary ${small}`} onClick={() => handleDownload(upload.upload_id)} title="Download the report PDF">
                    <DownloadIcon className="btn-icon" /> PDF
                </button>
            )}
            {inPanel && (
                <button className={`btn btn-secondary ${small}`} onClick={() => handleGuide(upload.upload_id)} title='Download the guide "How to read your report card" that is emailed with the report'>
                    <DownloadIcon className="btn-icon" /> How-to-read guide
                </button>
            )}
            {!inPanel && (
                <button className={`btn btn-secondary ${small}`} onClick={() => viewUploadDetails(upload.upload_id)}>
                    View <ChevronIcon className="btn-icon" />
                </button>
            )}
            <button
                className={`btn btn-outline-danger ${small} ${inPanel ? '' : 'btn-square'}`}
                onClick={() => handleDelete(upload.upload_id)}
                disabled={processing}
                title="Delete this upload"
                aria-label={`Delete upload ${upload.upload_id}`}
            >
                <TrashIcon className="btn-icon" />{inPanel && ' Delete'}
            </button>
        </>
    );

    const statusCell = (upload) => {
        const note = ['APPROVED', 'COMPLETED'].includes(upload.status)
            ? EMAIL_NOTES[upload.email_status] || EMAIL_NOTES.NOT_SENT
            : null;
        return (
            <>
                <span className={`badge ${getStatusBadge(upload.status)}`}>
                    {STATUS_LABELS[upload.status] || upload.status}
                </span>
                {busyId === upload.upload_id && (
                    <div className="cell-sub"><span className="spinner"></span> Working…</div>
                )}
                {busyId !== upload.upload_id && note && (
                    <div className={`cell-sub tone-${note.tone}`} title={upload.email_error || ''}>{note.text}</div>
                )}
                {upload.status === 'REJECTED' && upload.notes && (
                    <div className="cell-sub" title={upload.notes}>{upload.notes}</div>
                )}
            </>
        );
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Review uploads</h1>
                    <p>Check each upload and preview its report card, then approve it: the report card is emailed to the principal.</p>
                </div>
            </div>

            <div className="stats">
                <Stat value={stats.total} label="Total uploads" kind="total" filter="ALL" active={filter === 'ALL'} onSelect={setFilter} />
                <Stat value={stats.pending} label="Waiting for review" kind="pending" filter="PENDING" active={filter === 'PENDING'} onSelect={setFilter} />
                <Stat value={stats.approved} label="Approved" kind="approved" filter="APPROVED" active={filter === 'APPROVED'} onSelect={setFilter} />
                <Stat value={stats.completed} label="Report delivered" kind="completed" filter="COMPLETED" active={filter === 'COMPLETED'} onSelect={setFilter} />
                <Stat value={stats.rejected} label="Rejected" kind="rejected" filter="REJECTED" active={filter === 'REJECTED'} onSelect={setFilter} />
            </div>

            <div className="card">
                <Alert message={message} />

                <div className="tabs" role="tablist">
                    {FILTERS.map(f => (
                        <button
                            key={f}
                            role="tab"
                            aria-selected={filter === f}
                            className={`tab ${filter === f ? 'active' : ''}`}
                            onClick={() => setFilter(f)}
                        >
                            {f === 'ALL' ? 'All' : STATUS_LABELS[f]}<span className="count">{counts[f]}</span>
                        </button>
                    ))}
                </div>

                {selectedIds.length > 0 && (
                    <div className="bulk-bar">
                        <span>{selectedIds.length} selected</span>
                        <button className={`btn btn-danger ${small}`} onClick={handleBulkDelete} disabled={processing}>
                            Delete selected
                        </button>
                    </div>
                )}

                <div className="table-container">
                    <table className="rows-animate uploads-table" key={filter}>
                        <thead>
                            <tr>
                                <th className="col-check">
                                    <input
                                        type="checkbox"
                                        aria-label="Select all"
                                        onChange={handleSelectAll}
                                        checked={selectedIds.length === filteredUploads.length && filteredUploads.length > 0}
                                    />
                                </th>
                                <th>School and upload</th>
                                <th>Test and file</th>
                                <th className="num">Students</th>
                                <th>Status</th>
                                <th className="col-actions">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredUploads.length === 0 ? (
                                <tr>
                                    <td colSpan="6">
                                        <div className="empty-state"><InboxIcon /><div>No uploads here.</div></div>
                                    </td>
                                </tr>
                            ) : (
                                filteredUploads.map((upload, i) => (
                                    <tr
                                        key={upload.upload_id}
                                        style={{ '--i': i }}
                                        className={[
                                            'clickable',
                                            busyId === upload.upload_id ? 'row-busy' : '',
                                            selectedUpload?.upload_id === upload.upload_id ? 'is-open' : ''
                                        ].join(' ')}
                                        onClick={(e) => {
                                            // Buttons and checkboxes do their own thing; the rest of the row opens the details
                                            if (!e.target.closest('button, input, a')) viewUploadDetails(upload.upload_id);
                                        }}
                                    >
                                        <td className="col-check">
                                            <input
                                                type="checkbox"
                                                aria-label={`Select upload ${upload.upload_id}`}
                                                checked={selectedIds.includes(upload.upload_id)}
                                                onChange={() => handleSelectOne(upload.upload_id)}
                                            />
                                        </td>
                                        <td className="col-school">
                                            <div className="cell-title">{upload.school_name}</div>
                                            <div className="cell-sub nowrap">#{upload.upload_id} · {formatDate(upload.uploaded_at)}</div>
                                        </td>
                                        <td>
                                            <div className={upload.key_name ? 'cell-title' : 'cell-title muted'}>{upload.key_name || 'Scores file'}</div>
                                            <div className="cell-sub truncate" title={upload.file_name}>{upload.file_name}</div>
                                        </td>
                                        <td className="num">{upload.total_students}</td>
                                        <td>{statusCell(upload)}</td>
                                        <td className="col-actions">
                                            <div className="row-actions">{actionsFor(upload)}</div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {selectedUpload && (
                <div className="drawer-backdrop" onClick={closeDetails}>
                    <aside
                        className="drawer"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="drawer-title"
                        key={selectedUpload.upload_id}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="drawer-head">
                            <div>
                                <p className="eyebrow">Upload #{selectedUpload.upload_id}</p>
                                <h2 id="drawer-title">{selectedUpload.school_name}</h2>
                                <div className="small muted">
                                    {selectedUpload.key_name || 'Scores file (no answer key)'} · {selectedUpload.file_name}
                                </div>
                            </div>
                            <button ref={closeButtonRef} className={`btn btn-secondary ${small}`} onClick={closeDetails}>
                                Close
                            </button>
                        </div>

                        <div className="drawer-body">
                            <dl className="facts">
                                <div><dt>Status</dt><dd>{statusCell(selectedUpload)}</dd></div>
                                <div><dt>Students</dt><dd>{selectedUpload.total_students}</dd></div>
                                <div><dt>Uploaded</dt><dd>{formatDate(selectedUpload.uploaded_at)}</dd></div>
                                <div><dt>School ID</dt><dd>{selectedUpload.school_id}</dd></div>
                                <div><dt>District</dt><dd>{selectedUpload.district || '—'}</dd></div>
                                <div><dt>Principal email</dt><dd className="break">{selectedUpload.principal_email}</dd></div>
                            </dl>
                            {/* Only matters while the upload can still be approved */}
                            {selectedUpload.status === 'PENDING' && <DataChecks checks={checks} />}
                            {selectedUpload.email_error && selectedUpload.email_status !== 'SENT' && (
                                <div className="alert alert-warning small">Last email attempt: {selectedUpload.email_error}</div>
                            )}

                            <h3 className="drawer-section">Students</h3>
                            <div className="table-container">
                                <table className="rows-animate">
                                    <thead>
                                        <tr>
                                            <th>Roll no.</th>
                                            <th>Name</th>
                                            <th>Class</th>
                                            <th className="num">Score</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {students.map((student, index) => (
                                            <tr key={student.student_id || index} style={{ '--i': index }}>
                                                <td>{student.roll_number}</td>
                                                <td>{student.student_name}</td>
                                                <td>{student.class}</td>
                                                <td className="num">{scoreOf(student)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="drawer-foot">{actionsFor(selectedUpload, { inPanel: true })}</div>
                    </aside>
                </div>
            )}
        </div>
    );
}

export default AdminPanel;
