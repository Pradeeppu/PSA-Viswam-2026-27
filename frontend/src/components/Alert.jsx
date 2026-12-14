// Shows a message, plus an optional bullet list (e.g. problems found in an uploaded Excel file).
// message: { type: 'success' | 'error' | 'info' | 'warning', text, details?: string[] }
function Alert({ message, style }) {
    if (!message) return null;
    return (
        <div className={`alert alert-${message.type}`} style={style} role={message.type === 'error' ? 'alert' : 'status'}>
            {message.text}
            {message.details?.length > 0 && (
                <ul>
                    {message.details.map((d, i) => <li key={i}>{d}</li>)}
                </ul>
            )}
        </div>
    );
}

export default Alert;
