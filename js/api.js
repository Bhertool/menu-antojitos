import { CONFIG } from './config.js';

export const EDGE_CACHE_TIMEOUT_MS = 2500;
const FETCH_TIMEOUT_MS = 15000;

function extractMenuPayload(data) {
    if (!data || typeof data !== 'object' || !data.ok || !Array.isArray(data.items)) {
        return null;
    }
    return {
        items: data.items,
        schedule: data.schedule || null,
        config: data.config || null
    };
}

async function fetchMenuFromUrl(url, timeoutMs, fetchFn) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetchFn(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) {
            throw new Error(`Error HTTP ${response.status}`);
        }
        const data = await response.json();
        const payload = extractMenuPayload(data);
        if (!payload) {
            throw new Error(data?.error || 'Respuesta inválida del servidor');
        }
        return payload;
    } catch (err) {
        if (err && err.name === 'AbortError') {
            throw new Error('La carta tardó demasiado en responder');
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

export function readCachedMenu() {
    try {
        const raw = localStorage.getItem(CONFIG.CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.items)) return null;
        return {
            items: parsed.items,
            schedule: parsed.schedule || null,
            config: parsed.config || null
        };
    } catch {
        return null;
    }
}

export async function fetchLiveMenu({
    config = CONFIG,
    fetchFn = fetch,
    edgeTimeoutMs = EDGE_CACHE_TIMEOUT_MS,
    apiTimeoutMs = FETCH_TIMEOUT_MS
} = {}) {
    const cacheUrl = String(config?.MENU_CACHE_URL || '').trim();
    const apiUrl = String(config?.API_URL || '').trim();

    let payload = null;

    // 1) Intentar primero el Edge Cache (timeout corto: 2500 ms).
    // Si falla por red, timeout, CORS o payload inválido, cae en silencio a Apps Script.
    if (cacheUrl) {
        try {
            payload = await fetchMenuFromUrl(cacheUrl, edgeTimeoutMs, fetchFn);
        } catch {
            payload = null;
        }
    }

    // 2) Respaldo oficial en Google Apps Script (API_URL).
    // Con señal mala se corta a los 15 s para poder mostrar el error o la carta guardada.
    if (!payload) {
        if (!apiUrl || apiUrl.includes('PEGA_AQUI')) {
            throw new Error('Falta configurar API_URL en js/config.js');
        }
        payload = await fetchMenuFromUrl(apiUrl, apiTimeoutMs, fetchFn);
    }

    try {
        localStorage.setItem(config.CACHE_KEY, JSON.stringify({
            savedAt: Date.now(),
            ...payload
        }));
    } catch {
        // Ignorar si el almacenamiento local está restringido
    }

    return payload;
}