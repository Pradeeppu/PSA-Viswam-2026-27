import axios from 'axios';

// Session is kept per browser tab and cleared when the tab closes (safer on shared school computers).
const TOKEN_KEY = 'nsf_session_token';
const USER_KEY = 'nsf_session_user';

export const session = {
    get token() {
        return sessionStorage.getItem(TOKEN_KEY);
    },
    get user() {
        try {
            return JSON.parse(sessionStorage.getItem(USER_KEY));
        } catch {
            return null;
        }
    },
    save(token, user) {
        sessionStorage.setItem(TOKEN_KEY, token);
        sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    },
    clear() {
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(USER_KEY);
    }
};

// Backend address. Empty in development (Vite proxies /api to localhost:3000);
// set VITE_API_BASE_URL (e.g. https://reports-api.example.org) when the frontend is hosted separately.
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

const api = axios.create({ baseURL: `${API_BASE}/api` });

api.interceptors.request.use((config) => {
    const token = session.token;
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
});

// Expired or invalid session: drop it and go back to the login page
api.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401 && session.token) {
            session.clear();
            window.location.assign('/login');
        }
        return Promise.reject(error);
    }
);

function saveBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Downloads a generated report PDF using the logged-in session
export async function downloadReport(uploadId) {
    const response = await axios.get(`${API_BASE}/generated-reports/report_${uploadId}.pdf`, {
        headers: { Authorization: `Bearer ${session.token}` },
        responseType: 'blob'
    });
    saveBlob(response.data, `Report_Card_${uploadId}.pdf`);
}

// Downloads the guide "How to read your report card" that is emailed with the report
export async function downloadGuide(uploadId) {
    const response = await axios.get(`${API_BASE}/generated-reports/guide_${uploadId}.pdf`, {
        headers: { Authorization: `Bearer ${session.token}` },
        responseType: 'blob'
    });
    saveBlob(response.data, `How_to_read_report_card_${uploadId}.pdf`);
}

// Downloads an Excel template from the API (e.g. '/templates/answer-key'), named as the server says
export async function downloadTemplate(apiPath, fallbackName) {
    const response = await api.get(apiPath, { responseType: 'blob' });
    const disposition = response.headers['content-disposition'] || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    saveBlob(response.data, match ? match[1] : fallbackName);
}

// Server error as a message plus an optional list of details (e.g. problems found in an Excel file)
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
    const data = error.response?.data;
    return { text: data?.error || fallback, details: Array.isArray(data?.details) ? data.details : [] };
}

export default api;
