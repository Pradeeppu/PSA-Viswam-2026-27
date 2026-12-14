import { useState, useEffect, useRef } from 'react';
import api, { downloadTemplate, errorMessage } from '../lib/api';
import Alert from './Alert';
import SchoolForm, { EMPTY_SCHOOL, schoolFormValues } from './SchoolForm';
import { DownloadIcon, InboxIcon, PencilIcon, SchoolIcon, UploadIcon } from './Icons';

// What can be missing from a school's details, for the filter
const GAPS = {
    udise_code: 'No UDISE code',
    contact_name: 'No contact name',
    phone: 'No contact number'
};

const Missing = () => <span className="missing">Not added</span>;

// Every school with its UDISE code, contact person, number and email (the report card goes to the email)
function Schools() {
    const [schools, setSchools] = useState(null);
    const [search, setSearch] = useState('');
    const [gap, setGap] = useState('');
    const [message, setMessage] = useState(null);
    const [form, setForm] = useState(null); // null, or { mode: 'add' | 'edit', values }
    const [importing, setImporting] = useState(false);
    const fileInput = useRef(null);

    const load = async () => {
        try {
            const { data } = await api.get('/schools');
            setSchools(data.schools || []);
        } catch (error) {
            setSchools([]);
            setMessage({ type: 'error', ...errorMessage(error, 'Could not load the schools.') });
        }
    };

    useEffect(() => { load(); }, []);

    const list = schools || [];
    const query = search.trim().toLowerCase();
    const shown = list.filter(s => (!gap || !s[gap])
        && (!query || [s.school_name, s.school_id, s.udise_code, s.contact_name, s.phone, s.principal_email, s.district]
            .some(v => String(v || '').toLowerCase().includes(query))));
    const gapCount = (field) => list.filter(s => !s[field]).length;

    const saved = (school, mode) => {
        setForm(null);
        setMessage({ type: 'success', text: mode === 'add' ? `${school.school_name} added.` : `${school.school_name} updated.` });
        load();
    };

    const downloadList = async () => {
        try {
            await downloadTemplate('/schools/excel', 'NSF schools list.xlsx');
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Could not download the schools list.') });
        }
    };

    const importFile = async (file) => {
        if (!file) return;
        setImporting(true);
        setMessage(null);
        const body = new FormData();
        body.append('file', file);
        try {
            const { data } = await api.post('/schools/import', body);
            setMessage({ type: 'success', text: `${file.name}: ${data.message}` });
            await load();
        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'The schools could not be imported.') });
        } finally {
            setImporting(false);
            if (fileInput.current) fileInput.current.value = '';
        }
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">NSF admin</p>
                    <h1>Schools</h1>
                    <p>Each school's UDISE code, contact person and email. The report card is emailed to the email ID.</p>
                </div>
                <div className="page-head-actions">
                    <button className="btn btn-secondary" onClick={downloadList} title="All schools as an Excel file you can edit and import again">
                        <DownloadIcon className="btn-icon" /> Download Excel list
                    </button>
                    <button className="btn btn-secondary" onClick={() => fileInput.current?.click()} disabled={importing}>
                        {importing ? <><span className="spinner"></span> Importing…</> : <><UploadIcon className="btn-icon" /> Import from Excel</>}
                    </button>
                    <input ref={fileInput} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={(e) => importFile(e.target.files[0])} />
                    <button className="btn btn-primary" onClick={() => setForm({ mode: 'add', values: { ...EMPTY_SCHOOL } })}>
                        <SchoolIcon className="btn-icon" /> Add school
                    </button>
                </div>
            </div>

            <Alert message={message} />

            <div className="card">
                <div className="toolbar">
                    <div className="form-group grow">
                        <label htmlFor="schools-search">Find a school</label>
                        <input id="schools-search" type="text" placeholder="Name, ID, UDISE, contact, number or email" value={search} onChange={(e) => setSearch(e.target.value)} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="schools-gap">Show</label>
                        <select id="schools-gap" value={gap} onChange={(e) => setGap(e.target.value)}>
                            <option value="">All schools ({list.length})</option>
                            {Object.entries(GAPS).map(([field, label]) => (
                                <option key={field} value={field}>{label} ({gapCount(field)})</option>
                            ))}
                        </select>
                    </div>
                    <p className="toolbar-note small">
                        To add many schools at once: download the Excel list, add or change rows, then import it.
                        Rows are matched on School ID.
                    </p>
                </div>

                <div className="table-container">
                    <table className="rows-animate uploads-table schools-table" key={gap}>
                        <thead>
                            <tr>
                                <th>School</th>
                                <th>UDISE code</th>
                                <th>Contact name</th>
                                <th>Contact number</th>
                                <th>Email ID</th>
                                <th className="col-actions"><span className="sr-only">Actions</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {schools === null ? (
                                <tr><td colSpan="6"><div className="skeleton" style={{ width: '60%' }} /></td></tr>
                            ) : shown.length === 0 ? (
                                <tr>
                                    <td colSpan="6">
                                        <div className="empty-state">
                                            <InboxIcon />
                                            <div>{list.length ? 'No schools match.' : 'No schools yet. Use "Add school", or import an Excel list.'}</div>
                                        </div>
                                    </td>
                                </tr>
                            ) : shown.map((s, i) => (
                                <tr key={s.school_id} style={{ '--i': i }}>
                                    <td className="col-school">
                                        <div className="cell-title">{s.school_name}</div>
                                        <div className="cell-sub">{[s.school_id, s.district].filter(Boolean).join(' · ')}</div>
                                    </td>
                                    <td className="nowrap tabular">{s.udise_code || <Missing />}</td>
                                    <td>{s.contact_name || <Missing />}</td>
                                    <td className="nowrap tabular">{s.phone ? <a href={`tel:${s.phone.replace(/[^\d+]/g, '')}`}>{s.phone}</a> : <Missing />}</td>
                                    <td><span className="truncate" title={s.principal_email}>{s.principal_email}</span></td>
                                    <td className="col-actions">
                                        <div className="row-actions">
                                            <button className="btn btn-secondary btn-sm btn-square" onClick={() => setForm({ mode: 'edit', values: schoolFormValues(s) })}
                                                title="Edit school details" aria-label={`Edit ${s.school_name}`}>
                                                <PencilIcon className="btn-icon" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {form && <SchoolForm mode={form.mode} initial={form.values} onClose={() => setForm(null)} onSaved={saved} />}
        </div>
    );
}

export default Schools;
