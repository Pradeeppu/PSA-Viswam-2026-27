import { useState, useEffect } from 'react';
import api from '../lib/api';
import ReportFiles from './ReportFiles';
import Alert from './Alert';
import { InboxIcon } from './Icons';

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


    return (
        <div className="container">
            <div className="page-head">
                <div>
                    <p className="eyebrow">{user?.school_name || user?.school_id}</p>
                    <h1>School report cards</h1>
                    <p>NSF marks your students' answers and sends the report card to the principal by email. You can also download it here, with its guide and a detailed report for the subject teachers. When a test covers several grades, there is a school summary, a report card for each grade, and a pack for each subject teacher with their subject's page for every grade.</p>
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
                                            <ReportFiles
                                                uploadId={r.upload_id}
                                                label="Download"
                                                className="btn btn-primary btn-sm"
                                                onError={(text) => setMessage({ type: 'error', text })}
                                            />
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
