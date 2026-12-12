export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export function getAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('traide_admin_token');
}

export function setAdminSession(token: string, user: unknown): void {
  localStorage.setItem('traide_admin_token', token);
  localStorage.setItem('traide_admin_user', JSON.stringify(user));
}

export function clearAdminSession(): void {
  localStorage.removeItem('traide_admin_token');
  localStorage.removeItem('traide_admin_user');
}

export function getAdminUser(): {
  id: string;
  tenantId: string;
  tenantName: string;
  email: string;
  fullName: string;
  role: string;
} | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('traide_admin_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status}`);
  }
  return data as T;
}
