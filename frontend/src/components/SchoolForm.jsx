import { useState, useEffect, useRef } from 'react';
import api, { errorMessage } from '../lib/api';
import Alert from './Alert';

export const EMPTY_SCHOOL = { school_id: '', school_name: '', udise_code: '', contact_name: '', phone: '', principal_email: '', district: '' };

// The values to put in the form for a school from the API (empty strings instead of null)
export const schoolFormValues = (s) => Object.fromEntries(Object.keys(EMPTY_SCHOOL).map(k => [k, s?.[k] ?? '']));

// Side panel to add a school (mode 'add') or edit one (mode 'edit').
// Calls onSaved(school, mode) after saving and onClose to close.
function SchoolForm({ mode, initial, onClose, onSaved }) {
    const [values, setValues] = useState(() => ({ ...EMPTY_SCHOOL, ...initial }));
    const [error, setError] = useState(null);
    const [saving, setSaving] = useState(false);
    const firstField = useRef(null);
    // The latest onClose, so a parent re-render (e.g. a list refresh) does not move the focus
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    // Starts on the first field; Escape closes
    useEffect(() => {
        firstField.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    const field = (name) => ({ value: values[name], onChange: (e) => setValues(v => ({ ...v, [name]: e.target.value })) });

    const save = async (e) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        const { school_id, ...rest } = values;
        try {
            const { data } = mode === 'add'
                ? await api.post('/schools', values)
                : await api.put(`/schools/${encodeURIComponent(school_id)}`, rest);
            onSaved(data.school, mode);
        } catch (err) {
            setError({ type: 'error', ...errorMessage(err, 'Could not save the school.') });
            setSaving(false);
        }
    };

    return (
        <div className="drawer-backdrop" onClick={onClose}>
            <aside className="drawer drawer-narrow" role="dialog" aria-modal="true" aria-labelledby="school-form-title" onClick={(e) => e.stopPropagation()}>
                <form onSubmit={save} className="drawer-form">
                    <div className="drawer-head">
                        <div>
                            <p className="eyebrow">{mode === 'add' ? 'New school' : values.school_id}</p>
                            <h2 id="school-form-title">{mode === 'add' ? 'Add a school' : 'Edit school'}</h2>
                        </div>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close</button>
                    </div>
                    <div className="drawer-body">
                        <Alert message={error} />
                        {mode === 'add' && (
                            <div className="form-group">
                                <label htmlFor="f-id">School ID</label>
                                <input id="f-id" ref={firstField} type="text" {...field('school_id')} placeholder="For example SCH004" maxLength={20} required />
                                <div className="hint">A short code that never changes. It cannot be edited later.</div>
                            </div>
                        )}
                        <div className="form-group">
                            <label htmlFor="f-name">School name</label>
                            <input id="f-name" ref={mode === 'edit' ? firstField : undefined} type="text" {...field('school_name')} maxLength={150} required />
                        </div>
                        <div className="form-group">
                            <label htmlFor="f-udise">UDISE code <span className="muted">(optional)</span></label>
                            <input id="f-udise" type="text" inputMode="numeric" {...field('udise_code')} placeholder="11 digits" maxLength={15} />
                        </div>
                        <div className="form-row">
                            <div className="form-group">
                                <label htmlFor="f-contact">Contact name <span className="muted">(optional)</span></label>
                                <input id="f-contact" type="text" autoComplete="off" {...field('contact_name')} placeholder="Principal or headmaster" maxLength={100} />
                            </div>
                            <div className="form-group">
                                <label htmlFor="f-phone">Contact number <span className="muted">(optional)</span></label>
                                <input id="f-phone" type="tel" autoComplete="off" {...field('phone')} placeholder="98765 43210" maxLength={20} />
                            </div>
                        </div>
                        <div className="form-group">
                            <label htmlFor="f-email">Email ID</label>
                            <input id="f-email" type="email" autoComplete="off" {...field('principal_email')} maxLength={254} required />
                            <div className="hint">The school report card is emailed here when an upload is approved.</div>
                        </div>
                        <div className="form-group">
                            <label htmlFor="f-district">District <span className="muted">(optional)</span></label>
                            <input id="f-district" type="text" {...field('district')} maxLength={100} />
                        </div>
                    </div>
                    <div className="drawer-foot">
                        <button type="submit" className="btn btn-primary" disabled={saving}>
                            {saving && <span className="spinner"></span>} {mode === 'add' ? 'Add school' : 'Save changes'}
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
                    </div>
                </form>
            </aside>
        </div>
    );
}

export default SchoolForm;
