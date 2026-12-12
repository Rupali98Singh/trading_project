export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:4000/ws';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('traide_token');
}

export function setSession(token: string, user: unknown): void {
  localStorage.setItem('traide_token', token);
  localStorage.setItem('traide_user', JSON.stringify(user));
}

export function clearSession(): void {
  localStorage.removeItem('traide_token');
  localStorage.removeItem('traide_user');
}

export function getStoredUser(): {
  id: string;
  tenantId: string;
  tenantName: string;
  email: string;
  fullName: string;
  role: string;
} | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('traide_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    const code = data?.error?.code || 'API_ERROR';
    const err = new Error(errMsg) as Error & { code?: string };
    err.code = code;
    throw err;
  }
  return data as T;
}
