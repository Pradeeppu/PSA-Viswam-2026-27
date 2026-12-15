import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getReportFiles, downloadReportFile } from '../lib/api';
import { DownloadIcon, ChevronIcon } from './Icons';

const GROUPS = [
    ['emailed', 'Emailed to the principal'],
    ['subject', 'Subject teacher packs (every grade)'],
    ['more', 'More']
];

// A "PDFs" button that lists every PDF of a report card: with several grades, the school summary,
// a report card per grade and a pack per subject. Each PDF is made on first download.
function ReportFiles({ uploadId, label = 'PDFs', className = 'btn btn-secondary btn-sm', onError }) {
    const [open, setOpen] = useState(false);
    const [files, setFiles] = useState(null);
    const [busy, setBusy] = useState(null);
    const [place, setPlace] = useState(null);
    const box = useRef(null);
    const menu = useRef(null);
    const button = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const inside = (e) => e.target instanceof Node && (box.current?.contains(e.target) || menu.current?.contains(e.target));
        const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !inside(e)) setOpen(false); };
        // The list is drawn on top of the whole page (a table would clip it), so it closes when the page moves
        const away = (e) => { if (!inside(e)) setOpen(false); };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', close);
        window.addEventListener('resize', away);
        window.addEventListener('scroll', away, true);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', close);
            window.removeEventListener('resize', away);
            window.removeEventListener('scroll', away, true);
        };
    }, [open]);

    const toggle = async () => {
        if (open) return setOpen(false);
        // Below the button, or above it when there is no room below
        const r = button.current.getBoundingClientRect();
        const right = Math.max(8, window.innerWidth - r.right);
        setPlace(window.innerHeight - r.bottom > 380 || r.top < 380
            ? { top: r.bottom + 4, right, maxHeight: window.innerHeight - r.bottom - 12 }
            : { bottom: window.innerHeight - r.top + 4, right, maxHeight: r.top - 12 });
        setOpen(true);
        if (files) return;
        try {
            setFiles(await getReportFiles(uploadId));
        } catch {
            setOpen(false);
            onError?.('Could not load the list of PDFs. Please try again.');
        }
    };

    const download = async (f) => {
        setBusy(f.file);
        try {
            await downloadReportFile(f.file, f.download_name);
        } catch {
            onError?.(`Could not download "${f.name}". Preview or approve the report card first, then try again.`);
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="report-files" ref={box}>
            <button type="button" ref={button} className={className} onClick={toggle} aria-expanded={open} aria-haspopup="true">
                <DownloadIcon className="btn-icon" /> {label} <ChevronIcon className="btn-icon report-files-chevron" />
            </button>
            {open && createPortal(
                <div className="report-files-menu" role="menu" ref={menu} style={place || undefined}>
                    {!files ? <div className="report-files-loading"><span className="spinner"></span> Loading…</div> : GROUPS.map(([group, title]) => {
                        const items = files.filter(f => f.group === group);
                        if (!items.length) return null;
                        return (
                            <div key={group} className="report-files-group">
                                <div className="report-files-title">{title}</div>
                                {items.map(f => (
                                    <button key={f.file} type="button" role="menuitem" className="report-files-item" onClick={() => download(f)} disabled={busy === f.file}>
                                        {busy === f.file ? <span className="spinner"></span> : <DownloadIcon className="btn-icon" />}
                                        <span>{f.name}</span>
                                    </button>
                                ))}
                            </div>
                        );
                    })}
                </div>,
                document.body
            )}
        </div>
    );
}

export default ReportFiles;
