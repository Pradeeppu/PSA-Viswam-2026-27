import { useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { session } from './lib/api';
import Login from './components/Login';
import SchoolUpload from './components/SchoolUpload';
import AdminPanel from './components/AdminPanel';

function Navigation({ user, onLogout }) {
    const location = useLocation();
    const navigate = useNavigate();

    const logout = () => {
        session.clear();
        onLogout();
        navigate('/login', { replace: true });
    };

    const link = (to, label) => (
        <li>
            <Link to={to} className={`nav-link ${location.pathname === to ? 'active' : ''}`}>{label}</Link>
        </li>
    );

    return (
        <nav className="nav">
            <div className="nav-container">
                <div className="nav-brand">📊 NSF School Reports</div>
                {user && (
                    <ul className="nav-links">
                        {link('/', 'School Upload')}
                        {user.role === 'admin' && link('/admin', 'Admin Panel')}
                        <li>
                            <span className="nav-link" style={{ cursor: 'default' }}>
                                👤 {user.username}{user.school_name ? ` · ${user.school_name}` : ''}
                            </span>
                        </li>
                        <li>
                            <button className="btn btn-secondary" onClick={logout} style={{ padding: '0.4rem 0.9rem' }}>
                                Log out
                            </button>
                        </li>
                    </ul>
                )}
            </div>
        </nav>
    );
}

// Sends logged-out visitors to /login and non-admins away from admin pages.
// (The server enforces the same rules; this only keeps the UI tidy.)
function RequireRole({ user, roles, children }) {
    if (!user) return <Navigate to="/login" replace />;
    if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
    return children;
}

function App() {
    const [user, setUser] = useState(() => (session.token ? session.user : null));

    return (
        <Router>
            <Navigation user={user} onLogout={() => setUser(null)} />
            <Routes>
                <Route path="/login" element={user ? <Navigate to={user.role === 'admin' ? '/admin' : '/'} replace /> : <Login onLogin={setUser} />} />
                <Route path="/" element={<RequireRole user={user}><SchoolUpload user={user} /></RequireRole>} />
                <Route path="/admin" element={<RequireRole user={user} roles={['admin']}><AdminPanel /></RequireRole>} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </Router>
    );
}

export default App;
