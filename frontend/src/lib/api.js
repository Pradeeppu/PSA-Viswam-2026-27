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

const api = axios.create({ baseURL: '/api' });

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

// Downloads a generated report PDF using the logged-in session
export async function downloadReport(uploadId) {
    const response = await axios.get(`/generated-reports/report_${uploadId}.pdf`, {
        headers: { Authorization: `Bearer ${session.token}` },
        responseType: 'blob'
    });
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Report_Card_${uploadId}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
}

export default api;
