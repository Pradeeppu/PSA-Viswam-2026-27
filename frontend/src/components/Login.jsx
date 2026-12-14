import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api, { session } from '../lib/api';
import nsfIcon from '../assets/nsf-icon.png';

function Login({ onLogin }) {
    const navigate = useNavigate();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError(null);
        setLoading(true);
        try {
            const { data } = await api.post('/auth/login', { username, password });
            session.save(data.token, data.user);
            onLogin(data.user);
            navigate(data.user.role === 'admin' ? '/status' : '/', { replace: true });
        } catch (err) {
            setError(err.response?.data?.error || 'Login failed. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="login-wrap">
            <div className="login-card">
                <div className="login-side">
                    <div>
                        <img className="login-mark" src={nsfIcon} alt="" />
                        <h2>NSF School Reports</h2>
                        <p>Student assessment results for NorthSouth Foundation partner schools.</p>
                        <ul>
                            <li>NSF marks every student's answers</li>
                            <li>The principal receives the school report card by email</li>
                            <li>Schools can download their report cards here</li>
                        </ul>
                    </div>
                </div>

                <form className="login-form" onSubmit={handleSubmit}>
                    <p className="eyebrow">Welcome</p>
                    <h1>Log in</h1>
                    <p>Use the username and password NSF gave you.</p>

                    {error && <div className="alert alert-error" role="alert">{error}</div>}

                    <div className="form-group">
                        <label htmlFor="username">Username</label>
                        <input
                            id="username"
                            type="text"
                            autoComplete="username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            disabled={loading}
                            autoFocus
                            required
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="password">Password</label>
                        <input
                            id="password"
                            type="password"
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            disabled={loading}
                            required
                        />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={loading} style={{ width: '100%' }}>
                        {loading ? <><span className="spinner"></span> Logging in…</> : 'Log in'}
                    </button>
                </form>
            </div>
        </div>
    );
}

export default Login;
