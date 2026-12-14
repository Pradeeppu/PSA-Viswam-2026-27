import { useState, useEffect } from 'react';
import api, { downloadReport } from '../lib/api';
import Alert from './Alert';
import { DownloadIcon, InboxIcon } from './Icons';

const formatDate = (value) => (value ? new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric'
}) : '');

// What a school account sees: its own report cards, once NSF has approved them
function SchoolReports({ user }) {
    const [reports, setReports] = useState(null);
    const [message, setMessage] = useState(null);

    useEffect(() => {
        api.get('/uploads')
            .then(({ data }) => setReports(data.uploads || []))
            .catch(() => {
                setReports([]);
                setMessage({ type: 'error', text: 'Could not load your reports. Please refresh the page.' });
            });
    }, []);

    const download = async (id) => {
        try {
            await downloadReport(id);
        } catch {
            setMessage({ type: 'error', text: 'Could not download the report. Please try again.' });
        }
    };

    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">{user?.school_name || user?.school_id}</p>
                    <h1>School report cards</h1>
                    <p>NSF marks your students' answers and sends the report card to the principal by email. You can also download it here.</p>
                </div>
            </div>

            <div className="card">
                <Alert message={message} />
                {reports === null ? (
                    <div className="flex flex-col gap-xs">
                        <div className="skeleton" style={{ width: '40%' }} />
                        <div className="skeleton" style={{ width: '70%' }} />
                    </div>
                ) : reports.length === 0 ? (
                    <div className="empty-state">
                        <InboxIcon />
                        <div>No report cards yet. They appear here once NSF has approved your school's results.</div>
                    </div>
                ) : (
                    <div className="table-container">
                        <table className="rows-animate">
                            <thead>
                                <tr>
                                    <th>Test</th>
                                    <th className="num">Students</th>
                                    <th>Ready on</th>
                                    <th>Emailed to the principal</th>
                                    <th className="col-actions"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {reports.map((r, i) => (
                                    <tr key={r.upload_id} style={{ '--i': i }}>
                                        <td><div className="cell-title">{r.key_name || 'Student results'}</div></td>
                                        <td className="num">{r.total_students}</td>
                                        <td className="nowrap">{formatDate(r.reviewed_at)}</td>
                                        <td className="nowrap">{r.delivered_at ? formatDate(r.delivered_at) : <span className="muted">Not yet</span>}</td>
                                        <td className="col-actions">
                                            <button className="btn btn-secondary btn-sm" onClick={() => download(r.upload_id)}>
                                                <DownloadIcon className="btn-icon" /> Download PDF
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

export default SchoolReports;
