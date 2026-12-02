export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const cleanUrl = url.startsWith('/') ? url.slice(1) : url;
  const target = url.startsWith('/api/') ? url : cleanUrl;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(target, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    if (contentType.includes('application/json')) {
      const errBody = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Request failed (${response.status})`);
    }
    throw new Error(`Request failed (${response.status})`);
  }
  if (!contentType.includes('application/json')) {
    throw new Error('Backend API is not running on this host.');
  }
  return response.json() as Promise<T>;
}

export async function apiDownloadBlob(url: string, filename: string, token: string) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const errBody = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Download failed (${response.status})`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function resolveAssetUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/src/assets/')) {
    return url.slice(1);
  }
  return url;
}

export function buildWhatsAppUrl(phone?: string | null, message?: string): string {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const params = new URLSearchParams();
  if (normalized) {
    params.set('phone', normalized);
  }
  if (message) {
    params.set('text', message);
  }
  return `https://api.whatsapp.com/send?${params.toString()}`;
}

export function formatINR(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
