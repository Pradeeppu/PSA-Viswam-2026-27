import { useState, useEffect } from 'react';
import api, { errorMessage } from '../lib/api';
import Alert from './Alert';

const isExcelName = (name) => /\.(xlsx|xls)$/i.test(name || '');

function SchoolUpload({ user }) {
    const isAdmin = user?.role === 'admin';
    const [schools, setSchools] = useState([]);
    // A school account always uploads for its own school; only admins choose
    const [selectedSchool, setSelectedSchool] = useState(isAdmin ? '' : user?.school_id || '');
    const [file, setFile] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [message, setMessage] = useState(null);
    const [myUploads, setMyUploads] = useState([]);

    useEffect(() => {
        fetchSchools();
        if (!isAdmin && user?.school_id) fetchMyUploads(user.school_id);
    }, []);

    const fetchSchools = async () => {
        try {
            // Admins get every school, school accounts only their own (enforced by the server)
            const { data } = await api.get('/schools');
            setSchools(data.schools || []);
        } catch (error) {
            console.error('Error fetching schools:', error);
            setMessage({ type: 'error', text: 'Could not load the list of schools.' });
        }
    };

    const fetchMyUploads = async (schoolId) => {
        try {
            const { data } = await api.get('/uploads');
            setMyUploads(data.uploads.filter(u => u.school_id === schoolId));
        } catch (error) {
            console.error('Error fetching uploads:', error);
        }
    };

    const handleSchoolChange = (e) => {
        const schoolId = e.target.value;
        setSelectedSchool(schoolId);
        if (schoolId) {
            fetchMyUploads(schoolId);
        } else {
            setMyUploads([]);
        }
    };

    const handleDragOver = (e) => {
        e.preventDefault();
        setDragOver(true);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        setDragOver(false);
    };

    const handleDrop = (e) => {
        e.preventDefault();
        setDragOver(false);

        chooseFile(e.dataTransfer.files[0]);
    };

    const handleFileChange = (e) => chooseFile(e.target.files[0]);

    const chooseFile = (selectedFile) => {
        if (!selectedFile) return;
        if (isExcelName(selectedFile.name)) {
            setFile(selectedFile);
            setMessage(null);
        } else {
            setFile(null);
            setMessage({ type: 'error', text: 'Please upload only Excel files (.xlsx or .xls)' });
        }
    };

    const handleUpload = async () => {
        if (!selectedSchool) {
            setMessage({ type: 'error', text: 'Please select a school first' });
            return;
        }

        if (!file) {
            setMessage({ type: 'error', text: 'Please select a file to upload' });
            return;
        }

        setUploading(true);
        setMessage(null);

        const formData = new FormData();
        formData.append('file', file);
        // Only used for admins; the server takes a school account's school from its login
        formData.append('school_id', selectedSchool);

        try {
            const response = await api.post('/upload', formData);

            const warnings = response.data.warnings || [];
            setMessage({
                type: warnings.length ? 'warning' : 'success',
                text: `✅ File uploaded successfully! ${response.data.total_students} students processed. Status: ${response.data.status}` +
                    (warnings.length ? '. Please check:' : ''),
                details: warnings
            });

            setFile(null);
            fetchMyUploads(selectedSchool);

            // Reset file input
            const fileInput = document.getElementById('file-input');
            if (fileInput) fileInput.value = '';

        } catch (error) {
            setMessage({ type: 'error', ...errorMessage(error, 'Upload failed. Please try again.') });
        } finally {
            setUploading(false);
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

    return (
        <div className="container">
            <div className="card">
                <div className="card-header">
                    <h1 className="card-title">📤 Upload Student Data</h1>
                    <p>Upload your school's student response data in Excel format</p>
                </div>

                <Alert message={message} />

                <div className="form-group">
                    {isAdmin ? (
                        <>
                            <label htmlFor="school-select">Upload for school *</label>
                            <select
                                id="school-select"
                                value={selectedSchool}
                                onChange={handleSchoolChange}
                                disabled={uploading}
                            >
                                <option value="">-- Choose School --</option>
                                {schools.map(school => (
                                    <option key={school.school_id} value={school.school_id}>
                                        {school.school_name}
                                    </option>
                                ))}
                            </select>
                        </>
                    ) : (
                        <>
                            <label>School</label>
                            <div className="alert alert-info" style={{ margin: 0 }}>
                                🏫 {schools[0]?.school_name || user?.school_name || user?.school_id}
                            </div>
                        </>
                    )}
                </div>

                <div
                    className={`upload-area ${dragOver ? 'drag-over' : ''}`}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => document.getElementById('file-input').click()}
                >
                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📁</div>
                    <h3>Drag & Drop Excel File Here</h3>
                    <p style={{ color: 'var(--text-muted)', marginBottom: '1rem' }}>
                        or click to browse
                    </p>
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                        Supported formats: .xlsx, .xls (Max 10MB)
                    </p>
                    <input
                        id="file-input"
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleFileChange}
                        style={{ display: 'none' }}
                        disabled={uploading}
                    />
                </div>

                {file && (
                    <div className="alert alert-info" style={{ marginTop: '1rem' }}>
                        📄 Selected file: <strong>{file.name}</strong> ({(file.size / 1024).toFixed(2)} KB)
                    </div>
                )}

                <button
                    className="btn btn-primary"
                    onClick={handleUpload}
                    disabled={uploading || !file || !selectedSchool}
                    style={{ marginTop: '1rem', width: '100%' }}
                >
                    {uploading ? (
                        <>
                            <span className="spinner"></span>
                            Uploading...
                        </>
                    ) : (
                        <>
                            <span>⬆️</span>
                            Upload File
                        </>
                    )}
                </button>
            </div>

            {myUploads.length > 0 && (
                <div className="card" style={{ marginTop: '2rem' }}>
                    <div className="card-header">
                        <h2 className="card-title">📋 My Upload History</h2>
                    </div>

                    <div className="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>Upload ID</th>
                                    <th>File Name</th>
                                    <th>Students</th>
                                    <th>Status</th>
                                    <th>Uploaded At</th>
                                    <th>Admin Note</th>
                                </tr>
                            </thead>
                            <tbody>
                                {myUploads.map(upload => (
                                    <tr key={upload.upload_id}>
                                        <td>#{upload.upload_id}</td>
                                        <td>{upload.file_name}</td>
                                        <td>{upload.total_students}</td>
                                        <td>
                                            <span className={`badge ${getStatusBadge(upload.status)}`}>
                                                {upload.status}
                                            </span>
                                        </td>
                                        <td>{new Date(upload.uploaded_at).toLocaleString()}</td>
                                        <td style={{ color: 'var(--text-secondary)' }}>
                                            {upload.notes || (upload.status === 'REJECTED' ? 'No reason given' : '')}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <div className="card" style={{ marginTop: '2rem', background: 'rgba(59, 130, 246, 0.1)' }}>
                <h3>ℹ️ Instructions</h3>
                <ol style={{ paddingLeft: '1.5rem', color: 'var(--text-secondary)' }}>
                    <li>Upload Excel file with student response data</li>
                    <li>Ensure the file includes: student_name, class, roll_number, and one column per question or subject with numeric scores</li>
                    <li>Each roll number may appear only once per class; files with problems are rejected with a list of rows to fix</li>
                    <li>Wait for NSF Admin approval</li>
                    <li>Principal will receive automated report via email once approved</li>
                </ol>
            </div>
        </div>
    );
}

export default SchoolUpload;
