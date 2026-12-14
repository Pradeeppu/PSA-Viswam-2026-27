// Small line icons (stroke uses the text colour)
const base = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true
};

export const UploadIcon = (props) => (
    <svg {...base} {...props}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
);

export const DownloadIcon = (props) => (
    <svg {...base} {...props}><path d="M12 4v12" /><path d="m7 11 5 5 5-5" /><path d="M4 20h16" /></svg>
);

export const SheetIcon = (props) => (
    <svg {...base} {...props}><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5" /><path d="M8 12h8M8 16h8M12 12v8" /></svg>
);

export const KeyIcon = (props) => (
    <svg {...base} {...props}><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9" /><path d="m17 6 3 3" /><path d="m15 8 2 2" /></svg>
);

export const InboxIcon = (props) => (
    <svg {...base} {...props}><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" /></svg>
);

export const TrashIcon = (props) => (
    <svg {...base} {...props}><path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" /><path d="M9 7V4h6v3" /></svg>
);

export const RetryIcon = (props) => (
    <svg {...base} {...props}><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
);

export const ChevronIcon = (props) => (
    <svg {...base} {...props}><path d="m9 6 6 6-6 6" /></svg>
);

export const EyeIcon = (props) => (
    <svg {...base} {...props}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
);

export const SchoolIcon = (props) => (
    <svg {...base} {...props}><path d="m3 9 9-5 9 5-9 5-9-5Z" /><path d="M7 11.5V16c0 1.5 2.2 3 5 3s5-1.5 5-3v-4.5" /></svg>
);

export const PencilIcon = (props) => (
    <svg {...base} {...props}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
);

export const StatusIcon = (props) => (
    <svg {...base} {...props}><path d="m4 7 2 2 3-3" /><path d="m4 15 2 2 3-3" /><path d="M12 8h8M12 16h8" /></svg>
);

export const MenuIcon = (props) => (
    <svg {...base} {...props}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
);

export const LogoutIcon = (props) => (
    <svg {...base} {...props}><path d="M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3" /><path d="M10 16l-4-4 4-4" /><path d="M6 12h10" /></svg>
);
