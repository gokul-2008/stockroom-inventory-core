import { api } from './api';
import type { Location, UserProfile } from '../types/inventory';

export interface CreateLocationPayload {
  type: 'WAREHOUSE' | 'STORE' | 'BIN' | 'SERVICE_CENTRE';
  name: string;
  code: string;
  parentId?: string;
  city?: string;
  capacityUnits?: number;
}

export interface CreateUserPayload {
  email: string;
  fullName: string;
  role: string;
  companyId: string;
  primaryLocationId: string;
}

export const organisationService = {
  async getLocations(): Promise<Location[]> {
    const res = await api.get<{ locations: Location[] } | Location[]>('/organisation/locations');
    return Array.isArray(res.data) ? res.data : res.data.locations || [];
  },

  async createLocation(payload: CreateLocationPayload): Promise<Location> {
    const res = await api.post<Location>('/organisation/locations', payload);
    return res.data;
  },

  async getUsers(): Promise<UserProfile[]> {
    const res = await api.get<{ users: UserProfile[] } | UserProfile[]>('/organisation/users');
    return Array.isArray(res.data) ? res.data : res.data.users || [];
  },

  async createUser(payload: CreateUserPayload): Promise<UserProfile> {
    const res = await api.post<UserProfile>('/organisation/users', payload);
    return res.data;
  },

  async assignUserRole(userId: string, roleId: string): Promise<void> {
    await api.post(`/organisation/users/${userId}/roles`, { roleId });
  },

  async removeUserRole(userId: string, roleId: string): Promise<void> {
    await api.delete(`/organisation/users/${userId}/roles/${roleId}`);
  },
};
