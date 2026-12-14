import { formatCOP, getStoreStatus, showToast } from './ui.js';
import {
    SERVICES,
    MAX_QTY,
    resolveLines,
    orderTotal,
    orderCount,
    resolvePackagingRates,
    calculatePackaging,
    formatPackagingDetail,
    buildOrderMessage
} from './cart.js';

export const CUSTOMER_KEY = 'antojitos_customer_v1';
export const CUSTOMER_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
const money = value => formatCOP(value).replace(/\s/g, '');

export function clearCustomerStorage() {
    try {
        localStorage.removeItem(CUSTOMER_KEY);
    } catch {
        // Ignorar si el almacenamiento está restringido
    }
}

export function loadCustomer(now = Date.now()) {
    try {
        const raw = localStorage.getItem(CUSTOMER_KEY);
        if (!raw) return { name: '', service: 'aqui', detail: '' };
        const saved = JSON.parse(raw);
        const savedAt = Number(saved?.savedAt);
        if (!Number.isFinite(savedAt) || savedAt <= 0 || (now - savedAt) > CUSTOMER_TTL_MS) {
            clearCustomerStorage();
            return { name: '', service: 'aqui', detail: '' };
        }
        return {
            name: typeof saved.name === 'string' ? saved.name : '',
            service: Object.hasOwn(SERVICES, saved.service) ? saved.service : 'aqui',
            detail: typeof saved.detail === 'string' ? saved.detail : ''
        };
    } catch {
        return { name: '', service: 'aqui', detail: '' };
    }
}

export function saveCustomer(customer, now = Date.now()) {
    try {
        localStorage.setItem(CUSTOMER_KEY, JSON.stringify({
            name: customer.name,
            service: customer.service,
            detail: customer.detail,
            savedAt: now
        }));
    } catch {
        // Ignorar si el almacenamiento está restringido
    }
}

export function hasSavedCustomer(now = Date.now()) {
    const saved = loadCustomer(now);
    return Boolean(saved.name || saved.detail);
}

export function openExternalUrl(url) {
    try {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        return true;
    } catch {
        window.location.href = url;
        return false;
    }
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Conecta carrito + barra flotante + hoja del pedido.
 * getItems(): devuelve el menú vigente (para precios y disponibilidad).
 * getSchedule(): devuelve el horario cargado (o null si no cargó).
 * getPackagingRates(): devuelve las tarifas vigentes de empaque ({ alimento, bebida }).
 */
export function initOrder({
    cart,
    getItems,
    getSchedule,
    getPackagingRates,
    business,
    toastEl,
    onCustomerChange,
    onOpenCart,
    onOrderSubmitted
}) {
    const bar = document.querySelector('#cartBar');
    const barCount = document.querySelector('#cartCount');
    const barTotal = document.querySelector('#cartTotal');
    const dialog = document.querySelector('#cartDialog');
    const closeBtn = document.querySelector('#closeCartBtn');
    const linesEl = document.querySelector('#cartLines');
    const warning = document.querySelector('#cartWarning');
    const closedNotice = document.querySelector('#cartClosedNotice');
    const form = document.querySelector('#orderForm');
    const nameInput = form.elements.name;
    const detailInput = form.elements.detail;
    const notesInput = form.elements.notes;
    const detailField = document.querySelector('#detailField');
    const detailLabel = document.querySelector('#detailLabel');
    const savedDataRow = document.querySelector('#savedDataRow');
    const clearCustomerBtn = document.querySelector('#clearCustomerBtn');
    const packagingNotice = document.querySelector('#packagingNotice');
    const orderSummary = document.querySelector('#orderSummary');
    const orderSubtotalRow = document.querySelector('#orderSubtotalRow');
    const orderSubtotalEl = document.querySelector('#orderSubtotal');
    const orderPackagingRow = document.querySelector('#orderPackagingRow');
    const orderPackagingLabel = document.querySelector('#orderPackagingLabel');
    const orderPackagingEl = document.querySelector('#orderPackaging');
    const orderTotalLabel = document.querySelector('#orderTotalLabel');
    const totalEl = document.querySelector('#orderTotal');
    const submitBtn = document.querySelector('#sendOrderBtn');
    const clearBtn = document.querySelector('#clearCartBtn');
    const sentNote = document.querySelector('#sentNote');

    let lastCount = 0;

    const resolved = () => resolveLines(cart.lines(), getItems());
    const packagingRates = () =>
        typeof getPackagingRates === 'function' ? getPackagingRates() : resolvePackagingRates();

    function selectedService() {
        return form.elements.service.value || 'aqui';
    }

    function applyService() {
        const svc = SERVICES[selectedService()];
        detailField.hidden = !svc.detailShown;
        detailLabel.textContent = svc.detailLabel;
        detailInput.required = svc.detailRequired;
        detailInput.autocomplete = selectedService() === 'domicilio' ? 'street-address' : 'off';
    }

    function syncBadges() {
        document.querySelectorAll('[data-add-id]').forEach(btn => {
            const qty = cart.qtyForItem(btn.dataset.addId);
            const row = btn.closest('.menu-item');
            if (qty > 0) {
                btn.dataset.qty = String(qty);
                btn.textContent = `×${qty} +`;
                if (row) row.classList.add('is-in-cart');
            } else {
                btn.removeAttribute('data-qty');
                btn.textContent = '+';
                if (row) row.classList.remove('is-in-cart');
            }
        });
    }

    function makeStepper(line) {
        const wrap = document.createElement('div');
        wrap.className = 'stepper stepper--sm';
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', `Cantidad de ${line.item.nombre}`);

        const minus = document.createElement('button');
        minus.type = 'button';
        minus.textContent = '−';
        minus.setAttribute('aria-label', line.qty === 1 ? `Quitar ${line.item.nombre}` : 'Quitar uno');
        minus.addEventListener('click', () => cart.setQty(line.key, line.qty - 1));

        const out = document.createElement('output');
        out.textContent = String(line.qty);

        const plus = document.createElement('button');
        plus.type = 'button';
        plus.textContent = '+';
        plus.setAttribute('aria-label', 'Agregar uno');
        plus.disabled = line.qty >= MAX_QTY || !line.available;
        plus.addEventListener('click', () => cart.setQty(line.key, line.qty + 1));

        wrap.append(minus, out, plus);
        return wrap;
    }

    function renderLines(lines) {
        linesEl.replaceChildren();

        for (const line of lines) {
            const li = document.createElement('li');
            li.className = `cart-line${line.available ? '' : ' is-unavailable'}`;

            const info = document.createElement('div');
            info.className = 'cart-line__info';

            const name = document.createElement('div');
            name.className = 'cart-line__name';
            name.textContent = line.item.nombre;
            info.appendChild(name);

            if (line.additions && line.additions.length) {
                const adds = document.createElement('div');
                adds.className = 'cart-line__additions';
                adds.textContent = line.additions.map(a => `+ ${a.nombre}`).join(' · ');
                info.appendChild(adds);
            }

            const metaText = !line.available
                ? (line.itemAvailable === false
                    ? 'Agotado hoy — quítalo para continuar'
                    : 'Una adición se agotó hoy — quítalo para continuar')
                : [line.option, `${formatCOP(line.unitPrice ?? line.price)} c/u`].filter(Boolean).join(' · ');
            const meta = document.createElement('div');
            meta.className = 'cart-line__meta';
            meta.textContent = metaText;
            info.appendChild(meta);

            const side = document.createElement('div');
            side.className = 'cart-line__side';

            const price = document.createElement('span');
            price.className = 'cart-line__price';
            price.textContent = formatCOP(line.subtotal);

            side.append(price, makeStepper(line));
            li.append(info, side);
            linesEl.appendChild(li);
        }
    }

    function currentStoreStatus() {
        return getStoreStatus(typeof getSchedule === 'function' ? getSchedule() : null);
    }

    function renderClosedNotice() {
        if (!closedNotice) return;
        const status = currentStoreStatus();
        const isClosed = Boolean(status && !status.isOpen);
        closedNotice.hidden = !isClosed;
        if (isClosed) {
            closedNotice.textContent = `Estamos cerrados. Tu pedido se atenderá desde ${status.nextOpenText}`;
        }
    }

    function render() {
        const lines = resolved();
        const count = orderCount(lines);
        const productsTotal = orderTotal(lines);
        const packaging = calculatePackaging(lines, selectedService(), packagingRates());
        const hasPackaging = packaging.applies && packaging.total > 0;
        const grandTotal = productsTotal + packaging.total;
        const hasUnavailable = lines.some(l => !l.available);

        // Barra flotante
        bar.hidden = lines.length === 0;
        document.body.classList.toggle('has-cart', lines.length > 0);
        barCount.textContent = String(count);
        barTotal.textContent = money(grandTotal);
        bar.setAttribute('aria-label', `Ver pedido: ${count} productos, ${money(grandTotal)}`);

        if (count > lastCount && !bar.hidden && !reducedMotion()) {
            bar.animate(
                [{ scale: '1' }, { scale: '1.05' }, { scale: '1' }],
                { duration: 260, easing: 'ease-out' }
            );
        }
        lastCount = count;

        syncBadges();

        // Hoja del pedido
        if (!lines.length && dialog.open) dialog.close();
        renderLines(lines);
        warning.hidden = !hasUnavailable;
        warning.textContent = 'Algunos productos se agotaron. Quítalos para poder enviar el pedido.';
        renderClosedNotice();

        if (packagingNotice) {
            packagingNotice.hidden = !hasPackaging;
            if (hasPackaging) {
                packagingNotice.textContent = `Pedidos para llevar incluyen empaque (${money(packaging.foodRate)} alimentos · ${money(packaging.drinkRate)} bebidas).`;
            }
        }

        if (orderSummary) orderSummary.classList.toggle('has-breakdown', hasPackaging);
        if (orderSubtotalRow) orderSubtotalRow.hidden = !hasPackaging;
        if (orderSubtotalEl) orderSubtotalEl.textContent = money(productsTotal);
        if (orderPackagingRow) orderPackagingRow.hidden = !hasPackaging;
        if (orderPackagingLabel && hasPackaging) {
            const detail = formatPackagingDetail(packaging, ' · ');
            orderPackagingLabel.textContent = detail ? `Empaque (${detail})` : 'Empaque';
        }
        if (orderPackagingEl) orderPackagingEl.textContent = `+${money(packaging.total)}`;
        if (orderTotalLabel) orderTotalLabel.textContent = hasPackaging ? 'Total a pagar' : 'Total productos';

        totalEl.textContent = money(grandTotal);
        submitBtn.disabled = !count || hasUnavailable;
        submitBtn.textContent = count ? `Enviar pedido por WhatsApp · ${money(grandTotal)}` : 'Enviar pedido por WhatsApp';
    }

    function openCart() {
        if (typeof onOpenCart === 'function') onOpenCart();
        sentNote.hidden = true;
        render();
        dialog.scrollTop = 0;
        dialog.showModal();
        dialog.focus({ preventScroll: true });

        const lines = resolved();
        const count = orderCount(lines);
        if (count > 0) {
            const productsTotal = orderTotal(lines);
            const packaging = calculatePackaging(lines, selectedService(), packagingRates());
            window.MenuAnalytics?.trackCartOpen(count, productsTotal + packaging.total);
        }
    }

    // ── Eventos ──
    bar.addEventListener('click', openCart);
    closeBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => {
        if (e.target === dialog) dialog.close();
    });

    form.addEventListener('change', e => {
        if (e.target.name === 'service') {
            applyService();
            render();
        }
    });

    function syncSavedDataRow() {
        if (!savedDataRow) return;
        savedDataRow.hidden = !hasSavedCustomer();
    }

    function clearCustomerData({ silent = false } = {}) {
        clearCustomerStorage();
        nameInput.value = '';
        detailInput.value = '';
        notesInput.value = '';
        syncSavedDataRow();
        if (typeof onCustomerChange === 'function') onCustomerChange();
        if (!silent && toastEl) showToast(toastEl, 'Datos borrados de este dispositivo');
    }

    clearBtn.addEventListener('click', () => {
        cart.clear();
        showToast(toastEl, 'Pedido vaciado');
    });

    if (clearCustomerBtn) {
        clearCustomerBtn.addEventListener('click', () => clearCustomerData());
    }

    form.addEventListener('submit', e => {
        e.preventDefault();
        if (!form.reportValidity()) return;

        const lines = resolved();
        const itemsCount = orderCount(lines);
        if (!itemsCount || lines.some(l => !l.available)) return;

        const customer = {
            name: nameInput.value.trim(),
            service: selectedService(),
            detail: detailInput.value.trim(),
            notes: notesInput.value.trim()
        };
        saveCustomer(customer);
        syncSavedDataRow();
        if (typeof onCustomerChange === 'function') onCustomerChange();

        const productsTotal = orderTotal(lines);
        const packaging = calculatePackaging(lines, customer.service, packagingRates());
        const grandTotal = productsTotal + packaging.total;
        const storeStatus = currentStoreStatus();
        const message = buildOrderMessage({
            businessName: business.name,
            lines,
            total: productsTotal,
            packaging,
            customer,
            isOutOfHours: Boolean(storeStatus && !storeStatus.isOpen)
        });

        window.MenuAnalytics?.trackWhatsAppOrder({
            modalidad: customer.service,
            itemsCount,
            totalCop: grandTotal
        });

        const url = `${business.whatsappUrl}?text=${encodeURIComponent(message)}`;
        openExternalUrl(url);
        if (typeof onOrderSubmitted === 'function') onOrderSubmitted();

        sentNote.hidden = false;
    });

    cart.subscribe(render);

    // Datos recordados del último pedido (vencen automáticamente a los 30 días)
    const saved = loadCustomer();
    nameInput.value = saved.name;
    detailInput.value = saved.detail;
    form.elements.service.value = saved.service;
    applyService();
    syncSavedDataRow();
    render();

    return {
        /** Llamar cuando cambie el menú (llegó la versión en vivo). */
        refresh() {
            cart.prune(getItems());
            render();
        },
        refreshStatus: renderClosedNotice,
        syncBadges,
        clearCustomerData,
        hasSavedCustomer
    };
}
