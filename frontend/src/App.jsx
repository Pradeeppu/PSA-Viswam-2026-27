import { useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { session } from './lib/api';
import Login from './components/Login';
import UploadAnswers from './components/UploadAnswers';
import SchoolReports from './components/SchoolReports';
import DeliveryStatus from './components/DeliveryStatus';
import AdminPanel from './components/AdminPanel';
import AnswerKeys from './components/AnswerKeys';
import nsfLogo from './assets/nsf-logo.png';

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
                <Link to="/" className="nav-brand" aria-label="NSF School Reports home">
                    <img src={nsfLogo} alt="NorthSouth Foundation" />
                    <span className="nav-brand-text">
                        School Reports
                        <small>Assessment results and school report cards</small>
                    </span>
                </Link>
                {user && (
                    <ul className="nav-links">
                        {user.role === 'admin' ? (
                            <>
                                {link('/status', 'Delivery status')}
                                {link('/upload', 'Upload')}
                                {link('/admin', 'Review uploads')}
                                {link('/keys', 'Answer keys')}
                            </>
                        ) : link('/', 'Report cards')}
                        <li className="nav-user">
                            <span className="avatar" aria-hidden="true">{user.username.slice(0, 1)}</span>
                            <span>{user.username}{user.school_name ? ` · ${user.school_name}` : ''}</span>
                        </li>
                        <li>
                            <button className="btn btn-secondary btn-sm" onClick={logout}>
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
                <Route path="/login" element={user ? <Navigate to={user.role === 'admin' ? '/status' : '/'} replace /> : <Login onLogin={setUser} />} />
                {/* Admins start on the delivery status; a school account sees its report cards */}
                <Route path="/" element={<RequireRole user={user}>{user?.role === 'admin' ? <Navigate to="/status" replace /> : <SchoolReports user={user} />}</RequireRole>} />
                <Route path="/status" element={<RequireRole user={user} roles={['admin']}><DeliveryStatus /></RequireRole>} />
                <Route path="/upload" element={<RequireRole user={user} roles={['admin']}><UploadAnswers /></RequireRole>} />
                <Route path="/admin" element={<RequireRole user={user} roles={['admin']}><AdminPanel /></RequireRole>} />
                <Route path="/keys" element={<RequireRole user={user} roles={['admin']}><AnswerKeys /></RequireRole>} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </Router>
    );
}

export default App;
