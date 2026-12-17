import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';

export const api: AxiosInstance = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});

// The login stores the session as JSON under this key (see authService). Read the token from it,
// so requests carry the same Bearer token the rest of the app uses.
const SESSION_KEY = 'stockroom_session_v1';

function readSessionToken(): string | null {
  const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
  if (!raw) return localStorage.getItem('stockroom_auth_token');
  try {
    const token = (JSON.parse(raw) as { token?: unknown }).token;
    return typeof token === 'string' ? token : null;
  } catch {
    return null;
  }
}

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = readSessionToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiErrorResponse>) => {
    if (error.response) {
      const { status, data } = error.response;
      const apiErr = data?.error;
      const errorMessage = apiErr?.message || error.message || 'An unexpected API error occurred';
      const errorCode = apiErr?.code || `HTTP_${status}`;

      if (status === 401) {
        localStorage.removeItem('stockroom_auth_token');
        localStorage.removeItem('stockroom_session');
        localStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(SESSION_KEY);
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
      }

      const enhancedError = new Error(errorMessage) as Error & { code?: string; status?: number; details?: unknown };
      enhancedError.code = errorCode;
      enhancedError.status = status;
      enhancedError.details = apiErr?.details;
      return Promise.reject(enhancedError);
    }
    return Promise.reject(error);
  }
);
