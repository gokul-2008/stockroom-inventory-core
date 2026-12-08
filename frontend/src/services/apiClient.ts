import axios, { AxiosError, AxiosInstance } from 'axios';

export interface NormalizedApiError {
  status: number;
  code: string;
  message: string;
  details?: Record<string, string>;
}

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

// Explicit development adapter toggle. Defaults to true when no live backend API is configured.
export const IS_MOCK_ADAPTER_ACTIVE =
  import.meta.env.VITE_USE_MOCK_ADAPTER !== 'false';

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
    const normalized: NormalizedApiError = {
      status: error.response?.status ?? 0,
      code: error.response?.data?.code ?? 'NETWORK_OR_API_ERROR',
      message:
        error.response?.data?.message ||
        error.message ||
        'Unable to reach StockRoom backend service.',
      details: error.response?.data?.details,
    };
    return Promise.reject(normalized);
  },
);
