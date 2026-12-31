import axios, { AxiosError, AxiosInstance } from 'axios';

export interface NormalizedApiError {
  status: number;
  code: string;
  message: string;
  details?: Record<string, string>;
  isNotFound?: boolean;
  isUnauthorized?: boolean;
  isServerError?: boolean;
  isNetworkError?: boolean;
}

const env = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env as Record<string, string | undefined>)
  : {};

const API_BASE_URL =
  env.VITE_API_BASE_URL || 'http://localhost:4000/api';

// Explicit development adapter toggle. Defaults to true when no live backend API is configured.
export const IS_MOCK_ADAPTER_ACTIVE =
  env.VITE_USE_MOCK_ADAPTER !== 'false';

let authTokenAccessor: () => string | null = () => null;

export function registerAuthTokenAccessor(accessor: () => string | null): void {
  authTokenAccessor = accessor;
}

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = authTokenAccessor();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ message?: string; code?: string; details?: Record<string, string> }>) => {
    const status = error.response?.status ?? 0;
    let code = error.response?.data?.code ?? 'NETWORK_OR_API_ERROR';
    let message =
      error.response?.data?.message ||
      error.message ||
      'Unable to reach StockRoom backend service.';

    if (status === 404) {
      code = 'ENDPOINT_NOT_FOUND';
      message = error.response?.data?.message || 'This endpoint is not supported by the backend API (404 Not Found).';
    } else if (status === 401 || status === 403) {
      code = 'UNAUTHORIZED_OR_FORBIDDEN';
      message = error.response?.data?.message || 'Authentication required or insufficient permissions for this operation.';
    } else if (status >= 500) {
      code = 'SERVER_ERROR';
      message = error.response?.data?.message || 'StockRoom backend encountered an internal server error (500).';
    }

    const normalized: NormalizedApiError = {
      status,
      code,
      message,
      details: error.response?.data?.details,
      isNotFound: status === 404,
      isUnauthorized: status === 401 || status === 403,
      isServerError: status >= 500,
      isNetworkError: status === 0,
    };
    return Promise.reject(normalized);
  },
);
