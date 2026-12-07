import { CONFIG } from './config.js';
import { readCachedMenu, fetchLiveMenu } from './api.js';
import {
    renderCategories,
    renderMenu,
    renderError,
    renderStoreStatus,
    openDetailSheet,
    showToast,
    isAdditionItem
} from './ui.js';
import { createCart, resolvePackagingRates } from './cart.js';
import { initOrder } from './order.js';

const state = {
    items: [],
    schedule: null,
    remoteConfig: null,
    activeCategory: 'Todos',
    query: ''
};

const els = {
    brandLogo: document.querySelector('#brandLogo'),
    brandName: document.querySelector('#brandName'),
    brandTagline: document.querySelector('#brandTagline'),
    storeStatus: document.querySelector('#storeStatus'),
    nequiNumber: document.querySelector('#nequiNumber'),
    nequiHolder: document.querySelector('#nequiHolder'),
    copyNequiBtn: document.querySelector('#copyNequiBtn'),
    openQrBtn: document.querySelector('#openQrBtn'),
    nequiQrDialog: document.querySelector('#nequiQrDialog'),
    closeNequiQrBtn: document.querySelector('#closeNequiQrBtn'),
    nequiQrBadge: document.querySelector('#nequiQrBadge'),
    nequiQrFrame: document.querySelector('#nequiQrFrame'),
    nequiQrImg: document.querySelector('#nequiQrImg'),
    nequiQrError: document.querySelector('#nequiQrError'),
    nequiQrHolder: document.querySelector('#nequiQrHolder'),
    nequiQrKey: document.querySelector('#nequiQrKey'),
    copyNequiModalBtn: document.querySelector('#copyNequiModalBtn'),
    nequiQrStatus: document.querySelector('#nequiQrStatus'),
    whatsappLink: document.querySelector('#whatsappLink'),
    instagramLink: document.querySelector('#instagramLink'),
    themeToggle: document.querySelector('#themeToggle'),
    themeIcon: document.querySelector('#themeIcon'),
    searchInput: document.querySelector('#searchInput'),
    menuHint: document.querySelector('#menuHint'),
    closeHintBtn: document.querySelector('#closeHintBtn'),
    categoryStrip: document.querySelector('#categoryStrip'),
    menuContainer: document.querySelector('#menuContainer'),
    detailDialog: document.querySelector('#detailDialog'),
    closeSheetBtn: document.querySelector('#closeSheetBtn'),
    aboutTriggerBtn: document.querySelector('#aboutTriggerBtn'),
    aboutDialog: document.querySelector('#aboutDialog'),
    closeAboutBtn: document.querySelector('#closeAboutBtn'),
    aboutPortfolioLink: document.querySelector('#aboutPortfolioLink'),
    toast: document.querySelector('#toast')
};

const cart = createCart();
let order = null;

const THEME_COLORS = { dark: '#1a0f09', light: '#fdf6ea' };
const HINT_KEY = 'antojitos_hint_v1';

function dismissMenuHint() {
    if (els.menuHint) els.menuHint.hidden = true;
    try {
        localStorage.setItem(HINT_KEY, '1');
    } catch {
        // Ignorar si el almacenamiento local está restringido
    }
}

function initMenuHint() {
    if (!els.menuHint || !els.closeHintBtn) return;
    let dismissed = false;
    try {
        dismissed = Boolean(localStorage.getItem(HINT_KEY));
    } catch {
        dismissed = false;
    }
    if (!dismissed && cart.lines().length === 0) {
        els.menuHint.hidden = false;
    }
    els.closeHintBtn.addEventListener('click', dismissMenuHint);
}

function initBranding() {
    const b = CONFIG.BUSINESS;
    els.brandName.textContent = b.name;
    els.brandTagline.textContent = b.tagline;
    els.nequiNumber.textContent = b.nequiFormatted;
    els.nequiHolder.textContent = b.nequiSubtitle;
    els.whatsappLink.href = b.whatsappUrl;
    els.instagramLink.href = b.instagramUrl;

    if (els.nequiQrBadge) els.nequiQrBadge.textContent = b.nequiLabel;
    if (els.nequiQrHolder) els.nequiQrHolder.textContent = b.nequiHolder;
    if (els.nequiQrKey) els.nequiQrKey.textContent = b.nequiFormatted;
    if (els.copyNequiModalBtn) {
        els.copyNequiModalBtn.textContent = `Copiar llave · ${b.nequiFormatted}`;
    }

    if (b.logoUrl) {
        els.brandLogo.onload = () => { els.brandLogo.hidden = false; };
        els.brandLogo.onerror = () => { els.brandLogo.hidden = true; };
        els.brandLogo.src = b.logoUrl;
        if (els.brandLogo.complete && els.brandLogo.naturalWidth > 0) {
            els.brandLogo.hidden = false;
        }
    }
}

function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem('antojitos_theme'); } catch { /* ignorar */ }
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (systemDark ? 'dark' : 'light'), false);

    els.themeToggle.addEventListener('click', () => {
        const current = document.documentElement.dataset.theme || 'dark';
        applyTheme(current === 'dark' ? 'light' : 'dark', true);
    });
}

function applyTheme(mode, persist) {
    document.documentElement.dataset.theme = mode;
    els.themeIcon.textContent = mode === 'dark' ? '☀' : '☾';
    // La barra del navegador del celular acompaña al tema elegido
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
        m.content = THEME_COLORS[mode];
    });
    if (persist) {
        try { localStorage.setItem('antojitos_theme', mode); } catch { /* ignorar */ }
    }
}

function getFilteredItems() {
    const q = state.query.trim().toLowerCase();
    return state.items.filter(item => {
        const matchCat = state.activeCategory === 'Todos' || item.categoria === state.activeCategory;
        if (!matchCat) return false;
        if (!q) return true;
        const haystack = `${item.nombre} ${item.descripcion} ${item.categoria} ${(item.opciones || []).join(' ')}`.toLowerCase();
        return haystack.includes(q);
    });
}

function getAvailableAdditions() {
    return state.items.filter(item => isAdditionItem(item) && item.disponible);
}

function handleAdd(item, option, qty, additions = []) {
    cart.add(item.id, option, qty, additions);
    dismissMenuHint();
    const label = qty > 1 ? `${qty} × ${item.nombre}` : item.nombre;
    showToast(els.toast, `Agregado: ${label}`);
}

const menuHandlers = {
    onOpen: item => openDetailSheet(els.detailDialog, item, handleAdd, getAvailableAdditions()),
    onQuickAdd: item => {
        if (isAdditionItem(item)) return;
        // Sin opciones o con 1 sola opción: agrega directo; con varias: abre el detalle
        const options = item.opciones || [];
        if (options.length > 1) {
            openDetailSheet(els.detailDialog, item, handleAdd, getAvailableAdditions());
        } else {
            handleAdd(item, options.length === 1 ? options[0] : null, 1, []);
        }
    }
};

function updateView(useTransition = false) {
    const categories = [...new Set(state.items.map(i => i.categoria))];
    const paint = () => {
        renderCategories(els.categoryStrip, categories, state.activeCategory, cat => {
            state.activeCategory = cat;
            updateView(true);
        });
        renderMenu(els.menuContainer, getFilteredItems(), menuHandlers);
        if (order) order.syncBadges();
    };

    if (useTransition && document.startViewTransition) {
        document.startViewTransition(paint);
    } else {
        paint();
    }
}

async function refreshLive() {
    try {
        const live = await fetchLiveMenu();
        state.items = live.items;
        state.schedule = live.schedule;
        state.remoteConfig = live.config || null;
        syncNequiQr();
        renderStoreStatus(els.storeStatus, state.schedule);
        updateView(false);
        if (order) order.refresh();
    } catch (err) {
        if (!state.items.length) {
            renderError(
                els.menuContainer,
                'No pudimos cargar la carta. Revisa tu señal e inténtalo de nuevo.',
                loadData
            );
        } else {
            showToast(els.toast, 'Sin señal: mostrando la última carta guardada');
        }
        console.warn('Error cargando menú en vivo:', err.message);
    }
}

async function loadData() {
    const cached = readCachedMenu();
    if (cached && cached.items.length) {
        state.items = cached.items;
        state.schedule = cached.schedule;
        state.remoteConfig = cached.config || null;
        syncNequiQr();
        renderStoreStatus(els.storeStatus, state.schedule);
        updateView(false);
        if (order) order.refresh();
    }
    await refreshLive();
}

function getNequiQrUrl() {
    const remoteUrl = String(state.remoteConfig?.qr_nequi_url || '').trim();
    const fallbackUrl = String(CONFIG.NEQUI_QR_URL || '').trim();
    return remoteUrl || fallbackUrl;
}

function syncNequiQr() {
    const qrUrl = getNequiQrUrl();
    const hasQr = Boolean(qrUrl);
    if (els.openQrBtn) els.openQrBtn.hidden = !hasQr;
    if (!hasQr && els.nequiQrDialog?.open) {
        els.nequiQrDialog.close();
    }
    if (els.nequiQrImg && hasQr && els.nequiQrImg.dataset.qrSrc !== qrUrl) {
        els.nequiQrImg.dataset.qrSrc = qrUrl;
        if (els.nequiQrFrame) els.nequiQrFrame.hidden = false;
        if (els.nequiQrError) els.nequiQrError.hidden = true;
        els.nequiQrImg.src = qrUrl;
    }
}

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {
            // Respaldo para navegadores integrados (WhatsApp/Instagram) sin acceso al portapapeles async
        }
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('Portapapeles no disponible');
}

const copyTimers = new WeakMap();

function flashCopiedButton(btn, originalLabel) {
    if (!btn) return;
    clearTimeout(copyTimers.get(btn));
    btn.textContent = 'Llave copiada';
    btn.classList.add('is-copied');
    const timer = setTimeout(() => {
        btn.textContent = originalLabel;
        btn.classList.remove('is-copied');
    }, 2200);
    copyTimers.set(btn, timer);
}

async function copyNequiKey(triggerBtn, originalLabel, { insideModal = false } = {}) {
    window.MenuAnalytics?.trackNequiCopy();
    try {
        await copyText(CONFIG.BUSINESS.nequiRaw);
        flashCopiedButton(triggerBtn, originalLabel);
        if (insideModal && els.nequiQrStatus) {
            els.nequiQrStatus.textContent = 'Llave copiada';
        } else {
            showToast(els.toast, 'Llave copiada');
        }
    } catch {
        const fallbackMsg = `Llave: ${CONFIG.BUSINESS.nequiFormatted}`;
        if (insideModal && els.nequiQrStatus) {
            els.nequiQrStatus.textContent = fallbackMsg;
        } else {
            showToast(els.toast, fallbackMsg);
        }
    }
}

function initNequiQr() {
    syncNequiQr();
    if (!els.nequiQrDialog || !els.openQrBtn) return;

    const modalBtnLabel = `Copiar llave · ${CONFIG.BUSINESS.nequiFormatted}`;

    if (els.nequiQrImg) {
        els.nequiQrImg.addEventListener('load', () => {
            if (els.nequiQrFrame) els.nequiQrFrame.hidden = false;
            if (els.nequiQrError) els.nequiQrError.hidden = true;
        });
        els.nequiQrImg.addEventListener('error', () => {
            if (els.nequiQrFrame) els.nequiQrFrame.hidden = true;
            if (els.nequiQrError) els.nequiQrError.hidden = false;
        });
    }

    els.openQrBtn.addEventListener('click', () => {
        syncNequiQr();
        if (!getNequiQrUrl()) return;
        els.nequiQrDialog.scrollTop = 0;
        els.nequiQrDialog.showModal();
        els.nequiQrDialog.focus({ preventScroll: true });
        window.MenuAnalytics?.trackNequiQr();
    });

    if (els.closeNequiQrBtn) {
        els.closeNequiQrBtn.addEventListener('click', () => els.nequiQrDialog.close());
    }

    els.nequiQrDialog.addEventListener('click', e => {
        if (e.target === els.nequiQrDialog) els.nequiQrDialog.close();
    });

    els.nequiQrDialog.addEventListener('close', () => {
        if (els.copyNequiModalBtn) {
            clearTimeout(copyTimers.get(els.copyNequiModalBtn));
            els.copyNequiModalBtn.textContent = modalBtnLabel;
            els.copyNequiModalBtn.classList.remove('is-copied');
        }
        if (els.nequiQrStatus) els.nequiQrStatus.textContent = '';
    });

    if (els.copyNequiModalBtn) {
        els.copyNequiModalBtn.addEventListener('click', () => {
            copyNequiKey(els.copyNequiModalBtn, modalBtnLabel, { insideModal: true });
        });
    }
}

function initInteractions() {
    els.searchInput.addEventListener('input', e => {
        state.query = e.target.value;
        updateView(false);
    });

    els.closeSheetBtn.addEventListener('click', () => els.detailDialog.close());

    // Cerrar tocando el fondo oscuro fuera del diálogo
    els.detailDialog.addEventListener('click', e => {
        if (e.target === els.detailDialog) els.detailDialog.close();
    });

    els.copyNequiBtn.addEventListener('click', () => {
        copyNequiKey(els.copyNequiBtn, 'Copiar llave');
    });

    // Si volvió la señal, se actualiza la carta sin que el cliente haga nada
    window.addEventListener('online', refreshLive);
}

function initAbout() {
    if (!els.aboutDialog || !els.aboutTriggerBtn) return;

    const portfolioUrl = String(CONFIG.PORTFOLIO_URL || '').trim();
    if (els.aboutPortfolioLink) {
        if (portfolioUrl) {
            els.aboutPortfolioLink.href = portfolioUrl;
            els.aboutPortfolioLink.hidden = false;
        } else {
            els.aboutPortfolioLink.removeAttribute('href');
            els.aboutPortfolioLink.hidden = true;
        }
    }

    els.aboutTriggerBtn.addEventListener('click', () => {
        els.aboutDialog.scrollTop = 0;
        els.aboutDialog.showModal();
        els.aboutDialog.focus({ preventScroll: true });
    });

    if (els.closeAboutBtn) {
        els.closeAboutBtn.addEventListener('click', () => els.aboutDialog.close());
    }

    els.aboutDialog.addEventListener('click', e => {
        if (e.target === els.aboutDialog) els.aboutDialog.close();
    });
}

// Service worker: la carta abre al instante y funciona sin señal
function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(err => {
            console.warn('No se pudo registrar el service worker:', err.message);
        });
    });
}

initBranding();
initTheme();
initMenuHint();
order = initOrder({
    cart,
    getItems: () => state.items,
    getSchedule: () => state.schedule,
    getPackagingRates: () => resolvePackagingRates(state.remoteConfig),
    business: CONFIG.BUSINESS,
    toastEl: els.toast
});
initInteractions();
initNequiQr();
initAbout();
registerServiceWorker();
window.MenuAnalytics?.trackMenuOpen();
loadData();
setInterval(() => {
    if (state.schedule) {
        renderStoreStatus(els.storeStatus, state.schedule);
        if (order) order.refreshStatus();
    }
}, 60000);
