import { api } from './api';
import type { EmployeeRole } from '../types/inventory';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  tokenType: string;
  expiresIn: number;
  user?: {
    id: string;
    email: string;
    fullName: string;
    role: EmployeeRole;
    companyId: string;
    primaryLocationId: string;
    assignedLocationIds?: string[];
  };
}

export const authService = {
  async login(credentials: LoginRequest): Promise<LoginResponse> {
    const response = await api.post<LoginResponse>('/auth/login', credentials);
    if (response.data?.token) {
      localStorage.setItem('stockroom_auth_token', response.data.token);
    }
    return response.data;
  },

  logout(): void {
    localStorage.removeItem('stockroom_auth_token');
    localStorage.removeItem('stockroom_session');
  },

  getToken(): string | null {
    return localStorage.getItem('stockroom_auth_token');
  },

  isAuthenticated(): boolean {
    return Boolean(localStorage.getItem('stockroom_auth_token'));
  },
};
