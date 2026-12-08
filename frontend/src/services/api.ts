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

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = localStorage.getItem('stockroom_auth_token');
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
