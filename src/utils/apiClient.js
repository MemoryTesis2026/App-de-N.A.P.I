import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';

export const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://n-a-p-i.onrender.com';

const FastHttp = registerPlugin('FastHttp');

let fastHttpSupported = Capacitor.isNativePlatform();
let webCorsBlocked = false;
let inflightWarmup = null;
let lastWarmupOkAt = 0;

const WARMUP_TTL_MS = 45_000;
const VERIFIED_CACHE_KEY = 'napi_verified_auth_v1';
const VERIFIED_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 días

const resolveUrl = (urlOrPath) => {
  if (!urlOrPath) return API_BASE_URL;
  if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
    return urlOrPath;
  }
  return `${API_BASE_URL}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
};

const wrapRawResponse = ({ status, ok, data, url }) => ({
  status,
  ok: typeof ok === 'boolean' ? ok : status >= 200 && status < 300,
  url: url || '',
  text: async () => (typeof data === 'string' ? data : JSON.stringify(data ?? '')),
  json: async () => {
    if (typeof data === 'string') {
      return data ? JSON.parse(data) : {};
    }
    return data ?? {};
  }
});

const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Cliente HTTP optimizado para Android (Capacitor) y Web:
 * - En Android usa FastHttp (reutiliza sockets TLS Keep-Alive sin preflight CORS ni bloqueos IPv6).
 * - Si FastHttp no está disponible (ej. navegador o recarga en vivo), usa Chromium fetch con fallback automático a CapacitorHttp.
 */
export const apiFetch = async (urlOrPath, options = {}) => {
  const url = resolveUrl(urlOrPath);
  const method = (options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };
  const connectTimeout = options.connectTimeout || 7000;
  const readTimeout = options.timeoutMs || 18000;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  // 1. Ruta ultra-rápida en Android nativo para peticiones JSON / GET / PUT / DELETE
  if (fastHttpSupported && !isFormData) {
    try {
      const bodyStr =
        options.body == null
          ? null
          : typeof options.body === 'string'
            ? options.body
            : JSON.stringify(options.body);

      const res = await FastHttp.request({
        url,
        method,
        headers,
        body: bodyStr,
        connectTimeout,
        readTimeout
      });

      if (res && res.ok) {
        lastWarmupOkAt = Date.now();
      }
      return wrapRawResponse(res);
    } catch (err) {
      const code = err?.code || '';
      const msg = String(err?.message || '');
      if (code === 'UNIMPLEMENTED' || msg.includes('not implemented')) {
        fastHttpSupported = false;
      } else {
        throw err;
      }
    }
  }

  // 2. Ruta Web / Chromium WebView con reutilización HTTP/2
  if (!webCorsBlocked) {
    try {
      const fetchOpts = {
        method,
        headers,
        body: options.body,
        keepalive: !isFormData && (!options.body || String(options.body).length < 4096)
      };
      const res = await fetchWithTimeout(url, fetchOpts, readTimeout);
      if (res.ok) {
        lastWarmupOkAt = Date.now();
      }
      return res;
    } catch (err) {
      // Si en Android falla por CORS en WebView, conmutar automáticamente a CapacitorHttp nativo
      if (Capacitor.isNativePlatform() && err instanceof TypeError && !isFormData) {
        webCorsBlocked = true;
      } else if (!Capacitor.isNativePlatform()) {
        throw err;
      } else if (isFormData) {
        throw err;
      }
    }
  }

  // 3. Respaldo nativo CapacitorHttp con timeouts explícitos
  const parsedData =
    typeof options.body === 'string' && (headers['Content-Type'] || '').includes('application/json')
      ? JSON.parse(options.body)
      : options.body;

  const capRes = await CapacitorHttp.request({
    url,
    method,
    headers,
    data: parsedData,
    connectTimeout,
    readTimeout
  });

  if (capRes.status >= 200 && capRes.status < 300) {
    lastWarmupOkAt = Date.now();
  }

  return wrapRawResponse({
    status: capRes.status,
    ok: capRes.status >= 200 && capRes.status < 300,
    data: capRes.data,
    url: capRes.url
  });
};

/**
 * Precalienta la conexión TLS y despierta el servidor sin duplicar peticiones.
 */
export const warmUpBackend = ({ force = false } = {}) => {
  const now = Date.now();
  if (!force && now - lastWarmupOkAt < WARMUP_TTL_MS) {
    return Promise.resolve(true);
  }
  if (inflightWarmup) {
    return inflightWarmup;
  }

  inflightWarmup = apiFetch('/api/health', {
    method: 'GET',
    connectTimeout: 6000,
    timeoutMs: 25000
  })
    .then((res) => {
      if (res?.ok) {
        lastWarmupOkAt = Date.now();
        return true;
      }
      return false;
    })
    .catch(() => false)
    .finally(() => {
      inflightWarmup = null;
    });

  return inflightWarmup;
};

/* ─── Verificador Criptográfico Local para Re-ingreso Instantáneo (Stale-While-Revalidate) ─── */

const fallbackHash = (input) => {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
};

const computeVerifierHash = async (salt, email, password) => {
  const payload = `${salt}:${email.toLowerCase().trim()}:${password}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(payload);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch (e) {}
  return fallbackHash(payload);
};

const readVerifiedStore = () => {
  try {
    const raw = localStorage.getItem(VERIFIED_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
};

export const saveVerifiedLogin = async (email, password, authenticatedUser) => {
  if (!email || !password || !authenticatedUser?.role) return;
  try {
    const key = email.toLowerCase().trim();
    const salt = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const hash = await computeVerifierHash(salt, key, password);
    const store = readVerifiedStore();

    store[key] = {
      salt,
      hash,
      user: authenticatedUser,
      verifiedAt: Date.now()
    };

    // Conservar máximo 5 cuentas recientes en el dispositivo
    const entries = Object.entries(store)
      .sort((a, b) => (b[1]?.verifiedAt || 0) - (a[1]?.verifiedAt || 0))
      .slice(0, 5);

    localStorage.setItem(VERIFIED_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (e) {}
};

export const removeVerifiedLogin = (email) => {
  if (!email) return;
  try {
    const key = email.toLowerCase().trim();
    const store = readVerifiedStore();
    if (store[key]) {
      delete store[key];
      localStorage.setItem(VERIFIED_CACHE_KEY, JSON.stringify(store));
    }
  } catch (e) {}
};

export const getVerifiedCachedUser = async (email, password) => {
  if (!email || !password) return null;
  try {
    const key = email.toLowerCase().trim();
    const store = readVerifiedStore();
    const entry = store[key];
    if (!entry || !entry.salt || !entry.hash || !entry.user) return null;
    if (Date.now() - (entry.verifiedAt || 0) > VERIFIED_TTL_MS) return null;

    const candidateHash = await computeVerifierHash(entry.salt, key, password);
    if (candidateHash === entry.hash) {
      return entry.user;
    }
  } catch (e) {}
  return null;
};
