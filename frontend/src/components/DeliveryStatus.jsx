import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import api, { downloadReport, errorMessage } from '../lib/api';
import Alert from './Alert';
import { DownloadIcon, InboxIcon, PencilIcon, SchoolIcon, UploadIcon } from './Icons';
import useCountUp from '../lib/useCountUp';

// One state per school for the chosen test (worked out by the server)
const STATES = {
    DELIVERED: { label: 'Delivered', badge: 'badge-completed', stat: 'completed', plural: 'Delivered' },
    NOT_EMAILED: { label: 'Approved, not emailed', badge: 'badge-approved', stat: 'approved', plural: 'Approved, email not sent' },
    WAITING: { label: 'Waiting for approval', badge: 'badge-pending', stat: 'pending', plural: 'Waiting for approval' },
    NOT_UPLOADED: { label: 'Not uploaded yet', badge: 'badge-muted', stat: 'none', plural: 'Not uploaded yet' }
};
const ORDER = ['DELIVERED', 'NOT_EMAILED', 'WAITING', 'NOT_UPLOADED'];

const formatDate = (value, withTime = false) => (value ? new Date(value).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {})
}) : '');

function Stat({ value, label, kind, active, onClick }) {
    const shown = useCountUp(value);
    return (
        <button type="button" className={`stat stat-${kind} ${active ? 'selected' : ''}`} onClick={onClick} aria-pressed={active}>
            <div className="stat-value">{shown}</div>
            <div className="stat-label">{label}</div>
        </button>
    );
}

// Comma-separated file that opens in Excel
function saveCsv(rows, fileName) {
    const cell = (v) => {
        const text = String(v ?? '');
        // A leading = + - @ would be read by Excel as a formula
        const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
        return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const csv = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const EMPTY_FORM = { school_id: '', school_name: '', principal_email: '', district: '' };

function DeliveryStatus() {
    const [tests, setTests] = useState(null);
    const [keyId, setKeyId] = useState('');
    const [data, setData] = useState(null);
    const [filter, setFilter] = useState('ALL');
    const [search, setSearch] = useState('');
    const [message, setMessage] = useState(null);
    // School form in the side panel: null when closed, { mode: 'add' | 'edit', values }
    const [form, setForm] = useState(null);
    const [formError, setFormError] = useState(null);
    const [saving, setSaving] = useState(false);
    const firstField = useRef(null);

    useEffect(() => {
        api.get('/answer-keys')
            .then(({ data: d }) => {
                const keys = d.answer_keys || [];
                setTests(keys);
                // Newest test first; with no tests, every upload counts
                setKeyId(keys.length ? String(keys[0].key_id) : 'ALL');
            })
            .catch(() => { setTests([]); setKeyId('ALL'); });
    }, []);

    const load = async () => {
        if (!keyId) return;
        try {
            const { data: d } = await api.get('/delivery-status', { params: keyId === 'ALL' ? {} : { key_id: keyId } });
            setData(d);
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not load the delivery status.') });
        }
    };

    useEffect(() => {
        load();
        const timer = setInterval(load, 30000);
        return () => clearInterval(timer);
    }, [keyId]);

    // The side panel closes with Escape and starts on its first field
    useEffect(() => {
        if (!form) return undefined;
        firstField.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') setForm(null); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [form?.mode]);

    const test = tests?.find(t => String(t.key_id) === keyId);
    const schools = data?.schools || [];
    const counts = data?.counts || {};
    const total = data?.total || 0;
    const delivered = counts.DELIVERED || 0;
    const query = search.trim().toLowerCase();
    const shown = schools.filter(s => (filter === 'ALL' || s.state === filter)
        && (!query || [s.school_name, s.school_id, s.district, s.principal_email].some(v => (v || '').toLowerCase().includes(query))));

    const openAdd = () => { setFormError(null); setForm({ mode: 'add', values: { ...EMPTY_FORM } }); };
    const openEdit = (s) => {
        setFormError(null);
        setForm({ mode: 'edit', values: { school_id: s.school_id, school_name: s.school_name, principal_email: s.principal_email || '', district: s.district || '' } });
    };
    const setField = (name) => (e) => setForm(f => ({ ...f, values: { ...f.values, [name]: e.target.value } }));

    const saveSchool = async (e) => {
        e.preventDefault();
        setSaving(true);
        setFormError(null);
        const { school_id, ...rest } = form.values;
        try {
            if (form.mode === 'add') await api.post('/schools', form.values);
            else await api.put(`/schools/${encodeURIComponent(school_id)}`, rest);
            setMessage({ type: 'success', text: form.mode === 'add' ? `${form.values.school_name} added.` : `${form.values.school_name} updated.` });
            setForm(null);
            load();
        } catch (error) {
            setFormError({ type: 'error', ...errorMessage(error, 'Could not save the school.') });
        } finally {
            setSaving(false);
        }
    };

    const downloadPdf = async (s) => {
        try {
            await downloadReport(s.upload_id);
        } catch {
            setMessage({ type: 'error', text: `Could not download the report card for ${s.school_name}.` });
        }
    };

    const exportList = () => {
        const header = ['School ID', 'School', 'District', 'Principal email', 'Status', 'Test', 'Students', 'Uploaded on', 'Approved on', 'Delivered on'];
        const rows = shown.map(s => [
            s.school_id, s.school_name, s.district, s.principal_email, STATES[s.state].label, s.test_name || '',
            s.total_students ?? '', formatDate(s.uploaded_at), formatDate(s.approved_at), formatDate(s.delivered_at)
        ]);
        const name = `Delivery status - ${test ? test.name : 'all tests'}`.replace(/[^A-Za-z0-9 ._-]+/g, '');
        saveCsv([header, ...rows], `${name}.csv`);
    };

    const actions = (s) => {
        const upload = `/upload?school=${encodeURIComponent(s.school_id)}${test ? `&key=${test.key_id}` : ''}`;
        return (
            <div className="row-actions">
                {(s.state === 'DELIVERED' || s.state === 'NOT_EMAILED') && (
                    <button className="btn btn-secondary btn-sm" onClick={() => downloadPdf(s)} title="Download the report card PDF">
                        <DownloadIcon className="btn-icon" /> PDF
                    </button>
                )}
                {s.state === 'NOT_EMAILED' && <Link className="btn btn-primary btn-sm" to="/admin">Retry email</Link>}
                {s.state === 'WAITING' && <Link className="btn btn-primary btn-sm" to="/admin">Review</Link>}
                {s.state === 'NOT_UPLOADED' && (
                    <Link className="btn btn-secondary btn-sm" to={upload}><UploadIcon className="btn-icon" /> Upload</Link>
                )}
                <button className="btn btn-secondary btn-sm btn-square" onClick={() => openEdit(s)} title="Edit school details" aria-label={`Edit ${s.school_name}`}>
                    <PencilIcon className="btn-icon" />
                </button>
            </div>
        );
    };

    const sub = (s) => {
        if (s.state === 'NOT_EMAILED' && s.email_error) return <div className="cell-sub tone-bad" title={s.email_error}>Email failed (point here for why)</div>;
        if (s.state === 'NOT_EMAILED') return <div className="cell-sub tone-warn">Email is off, not sent</div>;
        if (s.newer_waiting) return <div className="cell-sub tone-warn">A newer upload is waiting for approval</div>;
        if (s.last_rejected_at) return <div className="cell-sub">Last upload rejected {formatDate(s.last_rejected_at)}</div>;
        return null;
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Delivery status</h1>
                    <p>Which schools have received their report card, and on which date.</p>
                </div>
                <div className="page-head-actions">
                    <button className="btn btn-secondary" onClick={exportList} disabled={!shown.length}>
                        <DownloadIcon className="btn-icon" /> Download list
                    </button>
                    <button className="btn btn-primary" onClick={openAdd}>
                        <SchoolIcon className="btn-icon" /> Add school
                    </button>
                </div>
            </div>

            <Alert message={message} />

            <div className="card">
                <div className="toolbar">
                    <div className="form-group">
                        <label htmlFor="status-test">Test</label>
                        <select id="status-test" value={keyId} onChange={(e) => { setKeyId(e.target.value); setFilter('ALL'); }} disabled={!tests}>
                            {(tests || []).map(t => (
                                <option key={t.key_id} value={t.key_id}>{t.name}{t.class_name ? ` (class ${t.class_name})` : ''}</option>
                            ))}
                            <option value="ALL">All tests</option>
                        </select>
                    </div>
                    <div className="form-group grow">
                        <label htmlFor="status-search">Find a school</label>
                        <input id="status-search" type="text" placeholder="Name, ID, district or email" value={search} onChange={(e) => setSearch(e.target.value)} />
                    </div>
                    <div className="delivery-progress" aria-label={`${delivered} of ${total} schools delivered`}>
                        <div className="delivery-progress-text">
                            <span className="delivery-progress-label"><strong>{delivered} of {total}</strong> schools have their report card</span>
                            <span>{total ? Math.round((delivered / total) * 100) : 0}%</span>
                        </div>
                        <div className="meter-track"><div className="meter-fill" style={{ width: `${total ? (delivered / total) * 100 : 0}%` }} /></div>
                    </div>
                </div>

                <div className="stats stats-4">
                    {ORDER.map(state => (
                        <Stat
                            key={state}
                            value={counts[state] || 0}
                            label={STATES[state].plural}
                            kind={STATES[state].stat}
                            active={filter === state}
                            onClick={() => setFilter(filter === state ? 'ALL' : state)}
                        />
                    ))}
                </div>

                <div className="table-container">
                    <table className="rows-animate uploads-table" key={`${keyId}-${filter}`}>
                        <thead>
                            <tr>
                                <th>School</th>
                                <th className="hide-narrow">Principal email</th>
                                <th>Status</th>
                                <th className="num">Students</th>
                                <th className="hide-narrow">Uploaded</th>
                                <th>Delivered on</th>
                                <th className="col-actions">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {!data ? (
                                <tr><td colSpan="7"><div className="skeleton" style={{ width: '60%' }} /></td></tr>
                            ) : shown.length === 0 ? (
                                <tr>
                                    <td colSpan="7">
                                        <div className="empty-state">
                                            <InboxIcon />
                                            <div>{schools.length ? 'No schools match.' : 'No schools yet. Use "Add school" to add the first one.'}</div>
                                        </div>
                                    </td>
                                </tr>
                            ) : shown.map((s, i) => (
                                <tr key={s.school_id} style={{ '--i': i }}>
                                    <td className="col-school">
                                        <div className="cell-title">{s.school_name}</div>
                                        <div className="cell-sub">{[s.school_id, s.district].filter(Boolean).join(' · ')}</div>
                                        <div className="cell-sub only-narrow">{s.principal_email}</div>
                                    </td>
                                    <td className="hide-narrow"><span className="truncate" title={s.principal_email}>{s.principal_email}</span></td>
                                    <td>
                                        <span className={`badge ${STATES[s.state].badge}`}>{STATES[s.state].label}</span>
                                        {sub(s)}
                                    </td>
                                    <td className="num">{s.total_students ?? <span className="muted">—</span>}</td>
                                    <td className="nowrap small hide-narrow">{formatDate(s.uploaded_at) || <span className="muted">—</span>}</td>
                                    <td className="nowrap">
                                        {s.delivered_at
                                            ? <><div className="cell-title">{formatDate(s.delivered_at)}</div><div className="cell-sub">{new Date(s.delivered_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</div></>
                                            : <span className="muted">—</span>}
                                    </td>
                                    <td className="col-actions">{actions(s)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {form && (
                <div className="drawer-backdrop" onClick={() => setForm(null)}>
                    <aside className="drawer drawer-narrow" role="dialog" aria-modal="true" aria-labelledby="school-form-title" onClick={(e) => e.stopPropagation()}>
                        <form onSubmit={saveSchool} className="drawer-form">
                            <div className="drawer-head">
                                <div>
                                    <p className="eyebrow">{form.mode === 'add' ? 'New school' : form.values.school_id}</p>
                                    <h2 id="school-form-title">{form.mode === 'add' ? 'Add a school' : 'Edit school'}</h2>
                                </div>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm(null)}>Close</button>
                            </div>
                            <div className="drawer-body">
                                <Alert message={formError} />
                                {form.mode === 'add' && (
                                    <div className="form-group">
                                        <label htmlFor="f-id">School ID</label>
                                        <input id="f-id" ref={firstField} type="text" value={form.values.school_id} onChange={setField('school_id')} placeholder="For example SCH004" maxLength={20} required />
                                        <div className="hint">A short code that never changes. It cannot be edited later.</div>
                                    </div>
                                )}
                                <div className="form-group">
                                    <label htmlFor="f-name">School name</label>
                                    <input id="f-name" ref={form.mode === 'edit' ? firstField : undefined} type="text" value={form.values.school_name} onChange={setField('school_name')} maxLength={150} required />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="f-email">Principal email</label>
                                    <input id="f-email" type="email" value={form.values.principal_email} onChange={setField('principal_email')} maxLength={254} required />
                                    <div className="hint">The report card is emailed here when an upload is approved.</div>
                                </div>
                                <div className="form-group">
                                    <label htmlFor="f-district">District <span className="muted">(optional)</span></label>
                                    <input id="f-district" type="text" value={form.values.district} onChange={setField('district')} maxLength={100} />
                                </div>
                            </div>
                            <div className="drawer-foot">
                                <button type="submit" className="btn btn-primary" disabled={saving}>
                                    {saving && <span className="spinner"></span>} {form.mode === 'add' ? 'Add school' : 'Save changes'}
                                </button>
                                <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
                            </div>
                        </form>
                    </aside>
                </div>
            )}
        </div>
    );
}

export default DeliveryStatus;
