import { CONFIG } from './config.js';
import { formatCOP, isAdditionCategory, isAdditionItem } from './ui.js';

const STORAGE_KEY = 'antojitos_cart_v1';
export const MAX_QTY = 20;

function normalizeAdditions(additions) {
    if (!Array.isArray(additions)) return [];
    const seen = new Set();
    const out = [];
    for (const a of additions) {
        if (!a || a.id == null) continue;
        const id = String(a.id);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
            id,
            nombre: typeof a.nombre === 'string' ? a.nombre : '',
            precio: Number(a.precio) || 0
        });
    }
    return out;
}

const additionsKey = additions =>
    normalizeAdditions(additions)
        .map(a => a.id)
        .sort()
        .join(',');

const keyOf = (id, option, additions = []) =>
    `${id}::${option || ''}::${additionsKey(additions)}`;

function isValidLine(l) {
    return l && typeof l.id === 'string' && Number.isInteger(l.qty) && l.qty > 0;
}

/**
 * Carrito guardado en localStorage. Guarda id + opción + adiciones + cantidad;
 * nombres y precios vigentes se actualizan desde el menú actual al resolver.
 */
export function createCart() {
    const listeners = new Set();
    let lines = [];

    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        if (Array.isArray(parsed)) {
            lines = parsed.filter(isValidLine).map(l => ({
                id: String(l.id),
                option: l.option || null,
                additions: normalizeAdditions(l.additions),
                qty: Math.min(MAX_QTY, l.qty)
            }));
        }
    } catch {
        lines = [];
    }

    function commit() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
        } catch {
            // Almacenamiento restringido: el carrito sigue funcionando en memoria
        }
        listeners.forEach(fn => fn());
    }

    return {
        lines: () => lines.map(l => {
            const additions = normalizeAdditions(l.additions);
            return { ...l, additions, key: keyOf(l.id, l.option, additions) };
        }),

        add(id, option, qty = 1, additions = []) {
            const normAdds = normalizeAdditions(additions);
            const key = keyOf(id, option, normAdds);
            const found = lines.find(l => keyOf(l.id, l.option, l.additions) === key);
            if (found) {
                found.qty = Math.min(MAX_QTY, found.qty + qty);
            } else {
                lines.push({
                    id: String(id),
                    option: option || null,
                    additions: normAdds,
                    qty: Math.min(MAX_QTY, qty)
                });
            }
            commit();
        },

        setQty(key, qty) {
            const idx = lines.findIndex(l => keyOf(l.id, l.option, l.additions) === key);
            if (idx === -1) return;
            if (qty <= 0) lines.splice(idx, 1);
            else lines[idx].qty = Math.min(MAX_QTY, qty);
            commit();
        },

        clear() {
            lines = [];
            commit();
        },

        /** Quita productos, opciones o adiciones que ya no existen en la carta. */
        prune(items) {
            if (!items.length) return;
            const byId = new Map(items.map(i => [String(i.id), i]));
            const before = JSON.stringify(lines);
            const merged = new Map();

            for (const l of lines) {
                const item = byId.get(l.id);
                if (!item || isAdditionItem(item)) continue;
                if (l.option && !(item.opciones || []).includes(l.option)) continue;

                const validAdds = normalizeAdditions(l.additions)
                    .map(a => {
                        const liveAdd = byId.get(a.id);
                        if (!liveAdd || !isAdditionItem(liveAdd)) return null;
                        return {
                            id: String(liveAdd.id),
                            nombre: liveAdd.nombre,
                            precio: Number(liveAdd.precio) || 0
                        };
                    })
                    .filter(Boolean);

                const key = keyOf(l.id, l.option, validAdds);
                const prev = merged.get(key);
                if (prev) {
                    prev.qty = Math.min(MAX_QTY, prev.qty + l.qty);
                } else {
                    merged.set(key, {
                        id: l.id,
                        option: l.option || null,
                        additions: validAdds,
                        qty: Math.min(MAX_QTY, l.qty)
                    });
                }
            }

            lines = [...merged.values()];
            if (JSON.stringify(lines) !== before) commit();
        },

        qtyForItem: id => lines.filter(l => l.id === String(id)).reduce((n, l) => n + l.qty, 0),

        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        }
    };
}

/** Une las líneas guardadas con los datos actuales del menú. */
export function resolveLines(lines, items) {
    const byId = new Map(items.map(i => [String(i.id), i]));
    const out = [];
    for (const l of lines) {
        const item = byId.get(l.id);
        if (!item) continue;
        const basePrice = Number(item.precio) || 0;
        const additions = normalizeAdditions(l.additions).map(a => {
            const liveAdd = byId.get(a.id);
            return liveAdd
                ? {
                    id: String(liveAdd.id),
                    nombre: liveAdd.nombre,
                    precio: Number(liveAdd.precio) || 0,
                    available: Boolean(liveAdd.disponible)
                }
                : { ...a, available: true };
        });
        const additionsSum = additions.reduce((sum, a) => sum + a.precio, 0);
        const unitPrice = basePrice + additionsSum;
        const itemAvailable = Boolean(item.disponible);
        const additionsAvailable = additions.every(a => a.available);
        out.push({
            key: l.key,
            item,
            option: l.option,
            additions,
            qty: l.qty,
            basePrice,
            unitPrice,
            price: unitPrice,
            subtotal: unitPrice * l.qty,
            available: itemAvailable && additionsAvailable,
            itemAvailable
        });
    }
    return out;
}

export const orderTotal = resolved =>
    resolved.filter(l => l.available).reduce((sum, l) => sum + l.subtotal, 0);

export const orderCount = resolved =>
    resolved.filter(l => l.available).reduce((n, l) => n + l.qty, 0);

export const SERVICES = {
    aqui: { label: 'Comer aquí', detailLabel: 'Mesa o referencia (opcional)', detailRequired: false, detailShown: true },
    llevar: { label: 'Para llevar', detailLabel: '', detailRequired: false, detailShown: false },
    domicilio: { label: 'Domicilio', detailLabel: 'Dirección de entrega', detailRequired: true, detailShown: true }
};

const DRINK_CATEGORY_RE = /bebida|limonada|jugo|caf[eé]|batido|malteada|smoothie|granizado|soda|gaseosa|t[eé]\b|infusi|arom[aá]tica|cerveza|michelada|agua/i;

function parsePackagingFee(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function resolvePackagingRates(remoteConfig = null) {
    return {
        alimento: parsePackagingFee(remoteConfig?.empaque_alimento, CONFIG.EMPAQUE_ALIMENTO),
        bebida: parsePackagingFee(remoteConfig?.empaque_bebida, CONFIG.EMPAQUE_BEBIDA)
    };
}

/**
 * Clasificador de empaque idéntico al backend:
 * - Adiciones -> $0 ('adicion')
 * - Bebidas -> empaque_bebida ('bebida')
 * - Resto (alimentos) -> empaque_alimento ('alimento')
 */
export function classifyPackagingCategory(category) {
    const clean = String(category || '').trim();
    if (isAdditionCategory(clean)) return 'adicion';
    if (DRINK_CATEGORY_RE.test(clean)) return 'bebida';
    return 'alimento';
}

export function serviceRequiresPackaging(service) {
    return service === 'llevar' || service === 'domicilio';
}

export function calculatePackaging(resolved, service, rates = resolvePackagingRates()) {
    const foodRate = parsePackagingFee(rates?.alimento, CONFIG.EMPAQUE_ALIMENTO);
    const drinkRate = parsePackagingFee(rates?.bebida, CONFIG.EMPAQUE_BEBIDA);

    if (!serviceRequiresPackaging(service)) {
        return {
            applies: false,
            foodCount: 0,
            drinkCount: 0,
            foodRate,
            drinkRate,
            total: 0
        };
    }

    let foodCount = 0;
    let drinkCount = 0;

    for (const line of resolved) {
        if (!line.available) continue;
        const kind = classifyPackagingCategory(line.item?.categoria);
        if (kind === 'bebida') drinkCount += line.qty;
        else if (kind === 'alimento') foodCount += line.qty;
    }

    return {
        applies: true,
        foodCount,
        drinkCount,
        foodRate,
        drinkRate,
        total: (foodCount * foodRate) + (drinkCount * drinkRate)
    };
}

export function formatPackagingDetail({ foodCount = 0, drinkCount = 0 }, separator = ' · ') {
    const parts = [];
    if (foodCount > 0) parts.push(`${foodCount} alim.`);
    if (drinkCount > 0) parts.push(`${drinkCount} beb.`);
    return parts.join(separator);
}

const money = value => formatCOP(value).replace(/\s/g, '');

/** Texto del pedido listo para WhatsApp (usa *negrita* de WhatsApp). */
export function buildOrderMessage({ businessName, lines, total, packaging = null, customer, isOutOfHours = false }) {
    const service = SERVICES[customer.service] || SERVICES.aqui;
    const out = [`*Pedido para ${businessName}*`, ''];

    out.push(`*Nombre:* ${customer.name}`);
    out.push(`*Servicio:* ${service.label}`);
    if (service.detailShown && customer.detail) {
        const label = customer.service === 'domicilio' ? 'Dirección' : 'Mesa';
        out.push(`*${label}:* ${customer.detail}`);
    }

    out.push('', '*Productos*');
    for (const l of lines.filter(x => x.available)) {
        const parts = [];
        if (l.option) parts.push(l.option);
        if (l.additions && l.additions.length) {
            parts.push(l.additions.map(a => `+ ${a.nombre}`).join(', '));
        }
        const detail = parts.length ? ` (${parts.join(', ')})` : '';
        out.push(`• ${l.qty}× ${l.item.nombre}${detail} — ${money(l.subtotal)}`);
    }

    const pack = packaging ?? calculatePackaging(lines, customer.service);
    if (pack && pack.total > 0) {
        const packDetail = formatPackagingDetail(pack, ', ');
        const packLabel = packDetail ? `Empaque (${packDetail})` : 'Empaque';
        out.push(
            '',
            `Subtotal productos: ${money(total)}`,
            `${packLabel}: ${money(pack.total)}`,
            `*Total a pagar: ${money(total + pack.total)}*`
        );
    } else {
        out.push('', `*Total productos: ${money(total)}*`);
    }

    if (customer.service === 'domicilio') {
        out.push('_El valor del domicilio se confirma por este chat._');
    }

    if (customer.notes) {
        out.push('', `*Notas:* ${customer.notes}`);
    }

    if (isOutOfHours) {
        out.push('', '_Pedido enviado fuera de horario_');
    }

    return out.join('\n');
}
