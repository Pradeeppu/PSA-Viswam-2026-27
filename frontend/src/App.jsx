import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { session } from './lib/api';
import Login from './components/Login';
import UploadAnswers from './components/UploadAnswers';
import SchoolReports from './components/SchoolReports';
import DeliveryStatus from './components/DeliveryStatus';
import Schools from './components/Schools';
import AdminPanel from './components/AdminPanel';
import AnswerKeys from './components/AnswerKeys';
import { EyeIcon, KeyIcon, LogoutIcon, MenuIcon, SchoolIcon, SheetIcon, StatusIcon, UploadIcon } from './components/Icons';
import nsfLogo from './assets/nsf-logo.png';
import nsfIcon from './assets/nsf-icon.png';

// The left menu, in groups. Admins follow the work from top to bottom; schools only see their report cards.
const ADMIN_MENU = [
    { title: 'Overview', items: [{ to: '/status', label: 'Delivery status', Icon: StatusIcon }] },
    {
        title: 'Results',
        items: [
            { to: '/upload', label: 'Upload answers', Icon: UploadIcon },
            { to: '/admin', label: 'Review uploads', Icon: EyeIcon }
        ]
    },
    {
        title: 'Setup',
        items: [
            { to: '/schools', label: 'Schools', Icon: SchoolIcon },
            { to: '/keys', label: 'Answer keys', Icon: KeyIcon }
        ]
    }
];
const SCHOOL_MENU = [{ title: null, items: [{ to: '/', label: 'Report cards', Icon: SheetIcon }] }];

const Brand = () => (
    <Link to="/" className="side-brand" aria-label="NSF School Reports home">
        <img className="brand-full" src={nsfLogo} alt="NorthSouth Foundation" />
        {/* Shown instead of the full logo when the menu is narrowed to icons */}
        <img className="brand-mark" src={nsfIcon} alt="NorthSouth Foundation" />
        <span>School Reports</span>
    </Link>
);

function Sidebar({ user, onLogout }) {
    const location = useLocation();
    const navigate = useNavigate();
    // On narrow screens the menu is hidden behind a button
    const [open, setOpen] = useState(false);

    useEffect(() => { setOpen(false); }, [location.pathname]);
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open]);

    const logout = () => {
        session.clear();
        onLogout();
        navigate('/login', { replace: true });
    };

    const menu = user.role === 'admin' ? ADMIN_MENU : SCHOOL_MENU;

    return (
        <>
            <header className="topbar">
                <button type="button" className="btn btn-secondary btn-sm btn-square" onClick={() => setOpen(true)}
                    aria-label="Open the menu" aria-expanded={open} aria-controls="side-menu">
                    <MenuIcon className="btn-icon" />
                </button>
                <Brand />
            </header>
            {open && <div className="side-backdrop" onClick={() => setOpen(false)} />}

            <aside id="side-menu" className={`sidebar ${open ? 'open' : ''}`}>
                <Brand />
                <nav className="side-nav" aria-label="Main menu">
                    {menu.map((group, g) => (
                        <div className="side-group" key={g}>
                            {group.title && <div className="side-group-title">{group.title}</div>}
                            <ul>
                                {group.items.map(({ to, label, Icon }) => (
                                    <li key={to}>
                                        <NavLink to={to} end title={label} className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}>
                                            <Icon className="side-icon" />
                                            <span>{label}</span>
                                        </NavLink>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </nav>

                <div className="side-user">
                    <span className="avatar" aria-hidden="true">{user.username.slice(0, 1)}</span>
                    <div className="side-user-text">
                        <div className="side-user-name">{user.username}</div>
                        <div className="side-user-role">{user.school_name || (user.role === 'admin' ? 'NSF admin' : 'School')}</div>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm btn-square" onClick={logout} title="Log out" aria-label="Log out">
                        <LogoutIcon className="btn-icon" />
                    </button>
                </div>
            </aside>
        </>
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

    const routes = (
        <Routes>
            <Route path="/login" element={user ? <Navigate to={user.role === 'admin' ? '/status' : '/'} replace /> : <Login onLogin={setUser} />} />
            {/* Admins start on the delivery status; a school account sees its report cards */}
            <Route path="/" element={<RequireRole user={user}>{user?.role === 'admin' ? <Navigate to="/status" replace /> : <SchoolReports user={user} />}</RequireRole>} />
            <Route path="/status" element={<RequireRole user={user} roles={['admin']}><DeliveryStatus /></RequireRole>} />
            <Route path="/schools" element={<RequireRole user={user} roles={['admin']}><Schools /></RequireRole>} />
            <Route path="/upload" element={<RequireRole user={user} roles={['admin']}><UploadAnswers /></RequireRole>} />
            <Route path="/admin" element={<RequireRole user={user} roles={['admin']}><AdminPanel /></RequireRole>} />
            <Route path="/keys" element={<RequireRole user={user} roles={['admin']}><AnswerKeys /></RequireRole>} />
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );

    return (
        <Router>
            {user ? (
                <div className="app-shell">
                    <Sidebar user={user} onLogout={() => setUser(null)} />
                    <main className="app-main">{routes}</main>
                </div>
            ) : (
                <>
                    <header className="login-header"><Brand /></header>
                    {routes}
                </>
            )}
        </Router>
    );
}

export default App;
