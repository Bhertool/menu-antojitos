import { CONFIG } from './config.js';

export const CONSENT_KEY = 'antojitos_cookie_consent_v1';

const CONSENT_VALUES = new Set(['accepted', 'essential']);

const STORAGE_KEYS = {
    source: 'antojitos_analytics_src_v1',
    menuOpen: 'antojitos_analytics_menu_open_v1',
    cartOpen: 'antojitos_analytics_cart_open_v1'
};

const VALID_MODALIDADES = new Set(['aqui', 'llevar', 'domicilio']);
const GTAG_BASE_URL = 'https://www.googletagmanager.com/gtag/js';

function sanitizeSource(raw) {
    const clean = String(raw ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return clean || '';
}

function normalizeModalidad(raw) {
    const clean = String(raw ?? '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    if (VALID_MODALIDADES.has(clean)) return clean;
    if (clean.includes('domicilio')) return 'domicilio';
    if (clean.includes('llevar')) return 'llevar';
    return 'aqui';
}

function toSafeInt(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num);
}

function buildTrackingGetUrl(apiUrl, payload) {
    const url = new URL(apiUrl);
    url.searchParams.set('action', payload.action);
    url.searchParams.set('event', payload.event);
    url.searchParams.set('src', payload.src);
    url.searchParams.set('modalidad', payload.modalidad);
    url.searchParams.set('monto', String(payload.monto));
    return url.toString();
}

function expireGaCookies(measurementId) {
    try {
        if (typeof document === 'undefined' || !document) return;
        const names = new Set(['_ga']);
        const suffix = String(measurementId || '').replace(/^G-/i, '').trim();
        if (suffix) names.add(`_ga_${suffix}`);

        const existing = typeof document.cookie === 'string' ? document.cookie : '';
        for (const part of existing.split(';')) {
            const name = part.split('=')[0].trim();
            if (name === '_ga' || name.startsWith('_ga_')) {
                names.add(name);
            }
        }

        const host = typeof window !== 'undefined' && window?.location?.hostname
            ? window.location.hostname
            : '';
        const domains = [''];
        if (host && host !== 'localhost' && !/^\d+(\.\d+)+$/.test(host)) {
            domains.push(host, `.${host}`);
            const parts = host.split('.');
            if (parts.length > 2) {
                domains.push(`.${parts.slice(-2).join('.')}`);
            }
        }

        const expired = 'Thu, 01 Jan 1970 00:00:00 GMT';
        for (const name of names) {
            for (const domain of domains) {
                const domainAttr = domain ? `; domain=${domain}` : '';
                document.cookie = `${name}=; expires=${expired}; max-age=0; path=/${domainAttr}; SameSite=Lax`;
            }
        }
    } catch {
        // Silencioso si el navegador restringe document.cookie
    }
}

export function createAnalytics(config = CONFIG) {
    const memorySession = new Map();
    let memoryConsent = null;
    let gaInitialized = false;
    let resolvedSource = null;

    const isEnabled = () => Boolean(config?.TRACKING_ENABLED);
    const getMeasurementId = () => String(config?.GA4_MEASUREMENT_ID || '').trim();

    function getLocalStorage() {
        try {
            if (typeof window !== 'undefined' && window && 'localStorage' in window) {
                return window.localStorage;
            }
            if (typeof localStorage !== 'undefined' && localStorage) {
                return localStorage;
            }
        } catch {
            // Acceso restringido
        }
        return null;
    }

    function getConsent() {
        try {
            const storage = getLocalStorage();
            if (storage && typeof storage.getItem === 'function') {
                const saved = storage.getItem(CONSENT_KEY);
                if (CONSENT_VALUES.has(saved)) {
                    memoryConsent = saved;
                    return saved;
                }
            }
        } catch {
            // localStorage restringido: usar respaldo en memoria
        }
        return CONSENT_VALUES.has(memoryConsent) ? memoryConsent : null;
    }

    function hasGaConsent() {
        return getConsent() === 'accepted';
    }

    function getSessionStorage() {
        try {
            if (typeof window !== 'undefined' && window && 'sessionStorage' in window) {
                return window.sessionStorage;
            }
            if (typeof sessionStorage !== 'undefined' && sessionStorage) {
                return sessionStorage;
            }
        } catch {
            // Acceso restringido
        }
        return null;
    }

    function readSession(key) {
        try {
            const storage = getSessionStorage();
            if (storage && typeof storage.getItem === 'function') {
                const value = storage.getItem(key);
                if (value !== null) return value;
            }
        } catch {
            // sessionStorage restringido: usar respaldo en memoria
        }
        return memorySession.has(key) ? memorySession.get(key) : null;
    }

    function writeSession(key, value) {
        const serialized = String(value);
        memorySession.set(key, serialized);
        try {
            const storage = getSessionStorage();
            if (storage && typeof storage.setItem === 'function') {
                storage.setItem(key, serialized);
            }
        } catch {
            // Ignorar si sessionStorage no está disponible
        }
    }

    function detectSource() {
        try {
            const search = typeof window !== 'undefined' && window?.location?.search
                ? window.location.search
                : '';
            if (search) {
                const params = new URLSearchParams(search);
                const fromUrl = sanitizeSource(params.get('src') || params.get('utm_source'));
                if (fromUrl) {
                    writeSession(STORAGE_KEYS.source, fromUrl);
                    resolvedSource = fromUrl;
                    return fromUrl;
                }
            }
        } catch {
            // Continuar con sessionStorage o valor por defecto
        }

        const stored = sanitizeSource(readSession(STORAGE_KEYS.source));
        if (stored) {
            resolvedSource = stored;
            return stored;
        }

        resolvedSource = 'directo';
        writeSession(STORAGE_KEYS.source, resolvedSource);
        return resolvedSource;
    }

    function getSource() {
        if (resolvedSource) return resolvedSource;
        return detectSource();
    }

    function callGtag(...args) {
        try {
            if (!isEnabled() || !hasGaConsent()) return;
            const measurementId = getMeasurementId();
            if (measurementId && typeof window !== 'undefined' && window && window[`ga-disable-${measurementId}`] === true) {
                return;
            }
            if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
                window.gtag(...args);
            }
        } catch {
            // Nunca bloquear si GA4 falla o fue bloqueado
        }
    }

    function disableGa4() {
        try {
            const measurementId = getMeasurementId();
            if (measurementId && typeof window !== 'undefined' && window) {
                window[`ga-disable-${measurementId}`] = true;
            }
            expireGaCookies(measurementId);
        } catch {
            // Silencioso
        }
    }

    function initGa4() {
        if (!isEnabled() || !hasGaConsent()) return;
        const measurementId = getMeasurementId();
        if (!measurementId) return;

        try {
            if (typeof window !== 'undefined' && window) {
                window[`ga-disable-${measurementId}`] = false;
                if (!Array.isArray(window.dataLayer)) {
                    window.dataLayer = [];
                }
                if (typeof window.gtag !== 'function') {
                    window.gtag = function gtag() {
                        window.dataLayer.push(arguments);
                    };
                }
            }

            if (!gaInitialized) {
                gaInitialized = true;
                const src = getSource();
                callGtag('js', new Date());
                callGtag('config', measurementId, {
                    send_page_view: true,
                    traffic_source_tag: src,
                    allow_google_signals: false,
                    allow_ad_personalization_signals: false
                });
            }

            if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
                const scriptUrl = `${GTAG_BASE_URL}?id=${encodeURIComponent(measurementId)}`;
                const alreadyLoaded = typeof document.querySelector === 'function'
                    && Boolean(document.querySelector(`script[src="${scriptUrl}"]`));

                if (!alreadyLoaded) {
                    const script = document.createElement('script');
                    script.async = true;
                    script.src = scriptUrl;
                    script.onerror = () => {};
                    const parent = document.head || document.documentElement;
                    if (parent && typeof parent.appendChild === 'function') {
                        parent.appendChild(script);
                    }
                }
            }
        } catch {
            // Silencioso: el menú debe operar 100% normal sin GA4
        }
    }

    function setConsent(preference) {
        if (!CONSENT_VALUES.has(preference)) return null;
        memoryConsent = preference;
        try {
            const storage = getLocalStorage();
            if (storage && typeof storage.setItem === 'function') {
                storage.setItem(CONSENT_KEY, preference);
            }
        } catch {
            // Ignorar si localStorage no está disponible
        }

        if (preference === 'accepted') {
            initGa4();
        } else {
            disableGa4();
        }
        return preference;
    }

    function sendToSheets(eventName, { modalidad = '', monto = 0 } = {}) {
        if (!isEnabled()) return;
        const apiUrl = String(config?.API_URL || '').trim();
        if (!apiUrl || apiUrl.includes('PEGA_AQUI')) return;

        const payload = {
            action: 'menu.track',
            event: String(eventName || '').trim(),
            src: getSource(),
            modalidad: modalidad ? normalizeModalidad(modalidad) : '',
            monto: toSafeInt(monto)
        };

        if (!payload.event) return;

        let sent = false;
        try {
            const nav = (typeof window !== 'undefined' && window && 'navigator' in window)
                ? window.navigator
                : (typeof navigator !== 'undefined' ? navigator : null);
            if (nav && typeof nav.sendBeacon === 'function') {
                const json = JSON.stringify(payload);
                const body = typeof Blob === 'function'
                    ? new Blob([json], { type: 'text/plain' })
                    : json;
                sent = Boolean(nav.sendBeacon(apiUrl, body));
            }
        } catch {
            sent = false;
        }

        const fetchFn = (typeof window !== 'undefined' && window && typeof window.fetch === 'function')
            ? window.fetch
            : (typeof fetch === 'function' ? fetch : null);

        if (!sent && fetchFn) {
            try {
                const url = buildTrackingGetUrl(apiUrl, payload);
                const promise = fetchFn(url, {
                    method: 'GET',
                    mode: 'no-cors',
                    keepalive: true
                });
                if (promise && typeof promise.catch === 'function') {
                    promise.catch(() => {});
                }
            } catch {
                // Silencioso: nunca interrumpir flujo ni navegación
            }
        }
    }

    function trackMenuOpen() {
        try {
            if (!isEnabled()) return false;
            if (readSession(STORAGE_KEYS.menuOpen) === '1') return false;

            const src = getSource();
            writeSession(STORAGE_KEYS.menuOpen, '1');
            sendToSheets('menu_open');
            callGtag('event', 'menu_session_open', {
                source_tag: src
            });
            return true;
        } catch {
            return false;
        }
    }

    function trackCartOpen(itemCount, totalCop) {
        try {
            if (!isEnabled()) return false;
            const count = toSafeInt(itemCount);
            if (count <= 0) return false;
            if (readSession(STORAGE_KEYS.cartOpen) === '1') return false;

            const value = toSafeInt(totalCop);
            const src = getSource();
            writeSession(STORAGE_KEYS.cartOpen, '1');
            sendToSheets('cart_open', { monto: value });
            callGtag('event', 'begin_checkout', {
                currency: 'COP',
                value,
                items_count: count,
                source_tag: src
            });
            return true;
        } catch {
            return false;
        }
    }

    function trackWhatsAppOrder({ modalidad, itemsCount, totalCop } = {}) {
        try {
            if (!isEnabled()) return false;
            const normalizedModalidad = normalizeModalidad(modalidad);
            const count = toSafeInt(itemsCount);
            const value = toSafeInt(totalCop);
            const src = getSource();

            sendToSheets('whatsapp_order', {
                modalidad: normalizedModalidad,
                monto: value
            });

            const gaParams = {
                currency: 'COP',
                value,
                order_type: normalizedModalidad,
                items_count: count,
                source_tag: src
            };
            callGtag('event', 'whatsapp_order', gaParams);
            callGtag('event', 'generate_lead', gaParams);
            return true;
        } catch {
            return false;
        }
    }

    function trackNequiCopy() {
        try {
            if (!isEnabled()) return false;
            const src = getSource();
            sendToSheets('nequi_copy');
            callGtag('event', 'nequi_copy_key', {
                source_tag: src
            });
            return true;
        } catch {
            return false;
        }
    }

    function trackNequiQr() {
        try {
            if (!isEnabled()) return false;
            const src = getSource();
            sendToSheets('nequi_qr');
            callGtag('event', 'nequi_open_qr', {
                source_tag: src
            });
            return true;
        } catch {
            return false;
        }
    }

    function init() {
        try {
            detectSource();
            const consent = getConsent();
            if (consent === 'accepted') {
                initGa4();
            } else if (consent === 'essential') {
                disableGa4();
            }
        } catch {
            // Silencioso
        }
    }

    init();

    return {
        getSource,
        getConsent,
        hasConsentDecision: () => getConsent() !== null,
        setConsent,
        trackMenuOpen,
        trackCartOpen,
        trackWhatsAppOrder,
        trackNequiCopy,
        trackNequiQr
    };
}

export const MenuAnalytics = createAnalytics(CONFIG);

try {
    if (typeof window !== 'undefined' && window) {
        window.MenuAnalytics = MenuAnalytics;
    }
} catch {
    // Silencioso
}
