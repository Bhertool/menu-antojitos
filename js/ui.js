const copFormatter = new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
});

const MAX_QTY = 20;
const ADDITIONS_RE = /^adiciones$/i;
const TRUSTED_IMAGE_HOST = 'res.cloudinary.com';

export function isTrustedImageUrl(url) {
    if (typeof url !== 'string') return false;
    const raw = url.trim();
    if (!raw || /[\u0000-\u001F\u007F]/.test(raw)) return false;
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'https:') return false;
        if (parsed.hostname.toLowerCase() !== TRUSTED_IMAGE_HOST) return false;
        if (parsed.username || parsed.password || parsed.port) return false;
        if (!parsed.pathname || parsed.pathname === '/') return false;
        return true;
    } catch {
        return false;
    }
}

function getSafeImageUrl(url) {
    if (!isTrustedImageUrl(url)) return '';
    return new URL(url.trim()).href;
}

export function normalizeSearchText(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

export function filterMenuItems(items, { activeCategory = 'Todos', query = '' } = {}) {
    const list = Array.isArray(items) ? items : [];
    const q = normalizeSearchText(query);
    if (q) {
        return list.filter(item => {
            const haystack = normalizeSearchText(
                `${item?.nombre || ''} ${item?.descripcion || ''} ${item?.categoria || ''} ${(item?.opciones || []).join(' ')}`
            );
            return haystack.includes(q);
        });
    }
    if (!activeCategory || activeCategory === 'Todos') return list;
    return list.filter(item => item?.categoria === activeCategory);
}

export function createSearchController({ inputEl, clearBtnEl, onQueryChange } = {}) {
    let currentQuery = '';

    const syncClearButton = () => {
        if (!clearBtnEl) return;
        const hasText = Boolean(inputEl ? inputEl.value.length : currentQuery.length);
        clearBtnEl.hidden = !hasText;
    };

    const setQuery = (rawValue, { notify = true } = {}) => {
        const next = String(rawValue ?? '');
        const changed = next !== currentQuery;
        currentQuery = next;
        if (inputEl && inputEl.value !== next) {
            inputEl.value = next;
        }
        syncClearButton();
        if (notify && changed && typeof onQueryChange === 'function') {
            onQueryChange(currentQuery);
        }
    };

    const clear = ({ restoreFocus = false, notify = true } = {}) => {
        const hadValue = Boolean(currentQuery || inputEl?.value);
        currentQuery = '';
        if (inputEl) inputEl.value = '';
        syncClearButton();
        if (restoreFocus && inputEl && typeof inputEl.focus === 'function') {
            inputEl.focus();
        }
        if (notify && hadValue && typeof onQueryChange === 'function') {
            onQueryChange('');
        }
    };

    if (inputEl) {
        inputEl.value = '';
        inputEl.addEventListener('input', e => {
            setQuery(e.target.value, { notify: true });
        });
        inputEl.addEventListener('keydown', e => {
            if (e.key === 'Escape' && (currentQuery || inputEl.value)) {
                e.preventDefault();
                clear({ restoreFocus: false, notify: true });
                if (typeof inputEl.blur === 'function') inputEl.blur();
            }
        });
    }

    if (clearBtnEl) {
        clearBtnEl.addEventListener('click', () => {
            clear({ restoreFocus: true, notify: true });
        });
    }

    syncClearButton();

    return {
        getQuery: () => currentQuery,
        hasQuery: () => Boolean(normalizeSearchText(currentQuery)),
        setQuery,
        clear
    };
}

export function formatCOP(value) {
    return copFormatter.format(Number(value) || 0);
}

export function isAdditionCategory(category) {
    return ADDITIONS_RE.test(String(category || '').trim());
}

export function isAdditionItem(item) {
    return isAdditionCategory(item?.categoria);
}

const NBSP = '\u00A0';

function parseMinutes(hhmm) {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    if (Number.isNaN(h)) return null;
    return h * 60 + (m || 0);
}

function format12h(hhmm) {
    const mins = parseMinutes(hhmm);
    if (mins === null) return '';
    const h24 = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    const suffix = h24 >= 12 ? `p.${NBSP}m.` : `a.${NBSP}m.`;
    const h12 = h24 % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')}${NBSP}${suffix}`;
}

function findNextOpen(daysByNum, todayNum, startOffset) {
    for (let offset = startOffset; offset <= 7; offset++) {
        const next = daysByNum.get((todayNum + offset) % 7);
        if (next && next.abierto && next.apertura) {
            const time = format12h(next.apertura);
            if (!time) continue;
            const dayName = String(next.dia || '');
            return {
                shortDay: offset === 1 ? 'mañana' : dayName.slice(0, 3).toLowerCase(),
                fullDay: offset === 1 ? 'mañana' : `el ${dayName.toLowerCase()}`,
                time
            };
        }
    }
    return null;
}

/**
 * Función pura de horario en zona America/Bogota.
 * Devuelve null si no hay horario cargado, o { isOpen, label, nextOpenText }.
 */
export function getStoreStatus(schedule, now = new Date()) {
    if (!schedule) return null;

    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Bogota',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(now);

    const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const todayNum = dayMap[parts.find(p => p.type === 'weekday')?.value];
    const hour = Number(parts.find(p => p.type === 'hour')?.value || 0) % 24;
    const minute = Number(parts.find(p => p.type === 'minute')?.value || 0);
    const nowMins = hour * 60 + minute;
    const daysByNum = new Map((schedule.dias || []).map(d => [Number(d.dia_num), d]));

    if (schedule.modo === 'ABIERTO') {
        return {
            isOpen: true,
            label: schedule.mensaje ? `Abierto · ${schedule.mensaje}` : 'Abierto ahora',
            nextOpenText: ''
        };
    }

    if (schedule.modo === 'CERRADO') {
        const next = !schedule.mensaje ? findNextOpen(daysByNum, todayNum, 1) : null;
        return {
            isOpen: false,
            label: schedule.mensaje ? `Cerrado · ${schedule.mensaje}` : 'Cerrado hoy',
            nextOpenText: next ? `${next.fullDay} a las ${next.time}` : 'el próximo horario de atención'
        };
    }

    const today = daysByNum.get(todayNum);

    if (today && today.abierto) {
        const openM = parseMinutes(today.apertura);
        const closeM = parseMinutes(today.cierre);
        if (openM !== null && closeM !== null) {
            const crossesMidnight = closeM <= openM;
            const isOpen = crossesMidnight
                ? (nowMins >= openM || nowMins < closeM)
                : (nowMins >= openM && nowMins < closeM);

            if (isOpen) {
                return {
                    isOpen: true,
                    label: `Abierto · Hasta ${format12h(today.cierre)}`,
                    nextOpenText: ''
                };
            }
            if (nowMins < openM) {
                const openTime = format12h(today.apertura);
                return {
                    isOpen: false,
                    label: `Cerrado · Abrimos hoy ${openTime}`,
                    nextOpenText: `hoy a las ${openTime}`
                };
            }
        }
    }

    const next = findNextOpen(daysByNum, todayNum, 1);
    if (next) {
        return {
            isOpen: false,
            label: `Cerrado · Abrimos ${next.shortDay} ${next.time}`,
            nextOpenText: `${next.fullDay} a las ${next.time}`
        };
    }

    return {
        isOpen: false,
        label: schedule.mensaje ? `Cerrado · ${schedule.mensaje}` : 'Cerrado',
        nextOpenText: 'el próximo horario de atención'
    };
}

export function renderStoreStatus(el, schedule) {
    if (!el) return;
    const status = getStoreStatus(schedule);
    if (!status) {
        el.hidden = true;
        return;
    }

    el.hidden = false;
    el.className = `status-pill ${status.isOpen ? 'is-open' : 'is-closed'}`;

    const dot = document.createElement('span');
    dot.className = 'status-pill__dot';
    dot.setAttribute('aria-hidden', 'true');

    const textWrap = document.createElement('span');
    textWrap.className = 'status-pill__text';

    const sepIdx = status.label.indexOf(' · ');
    if (sepIdx !== -1) {
        const head = document.createElement('span');
        head.className = 'status-pill__head';
        head.textContent = status.label.slice(0, sepIdx);

        const sep = document.createElement('span');
        sep.className = 'status-pill__sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = ' · ';

        const time = document.createElement('span');
        time.className = 'status-pill__time';
        time.textContent = status.label.slice(sepIdx + 3);

        textWrap.append(head, sep, time);
    } else {
        const head = document.createElement('span');
        head.className = 'status-pill__head';
        head.textContent = status.label;
        textWrap.appendChild(head);
    }

    el.replaceChildren(dot, textWrap);
}

export function renderCategories(stripEl, categories, activeCategory, onSelect) {
    const allCats = ['Todos', ...categories];
    stripEl.replaceChildren();

    allCats.forEach(cat => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cat-pill';
        btn.role = 'tab';
        btn.textContent = cat;
        btn.setAttribute('aria-selected', String(cat === activeCategory));
        btn.addEventListener('click', () => onSelect(cat));
        stripEl.appendChild(btn);
    });
}

function placeholderThumb() {
    const span = document.createElement('span');
    span.className = 'menu-item__thumb menu-item__thumb--empty';
    span.setAttribute('aria-hidden', 'true');
    return span;
}

function createThumb(item) {
    const safeUrl = getSafeImageUrl(item?.foto_url);
    if (!safeUrl) return placeholderThumb();

    const img = document.createElement('img');
    img.className = 'menu-item__thumb';
    img.src = safeUrl;
    img.alt = item.nombre;
    img.loading = 'lazy';
    img.decoding = 'async';
    // Sin señal o foto rota: se muestra el placeholder en vez de un hueco
    img.onerror = () => img.replaceWith(placeholderThumb());
    return img;
}

/**
 * handlers.onOpen(item): abrir el detalle
 * handlers.onQuickAdd(item): tocar el "+" de la fila
 */
export function renderMenu(containerEl, items, handlers) {
    containerEl.replaceChildren();

    if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.innerHTML = '<p>No encontramos productos con ese filtro.</p>';
        containerEl.appendChild(empty);
        return;
    }

    const grouped = new Map();
    for (const item of items) {
        if (!grouped.has(item.categoria)) grouped.set(item.categoria, []);
        grouped.get(item.categoria).push(item);
    }

    for (const [category, list] of grouped.entries()) {
        const isAdditionsSection = isAdditionCategory(category);
        const section = document.createElement('section');
        section.className = `cat-section${isAdditionsSection ? ' cat-section--additions' : ''}`;

        const heading = document.createElement('div');
        heading.className = 'cat-heading';
        heading.innerHTML = `<h2></h2><span></span>`;
        heading.querySelector('h2').textContent = category;
        heading.querySelector('span').textContent = `${list.length}`;

        const ornament = document.createElement('div');
        ornament.className = 'cat-ornament';
        ornament.setAttribute('aria-hidden', 'true');
        ornament.appendChild(document.createElement('i'));

        const listWrap = document.createElement('div');
        listWrap.className = 'item-list';

        for (const item of list) {
            const isAddition = isAdditionItem(item);
            const row = document.createElement('div');
            row.className = `menu-item${item.disponible ? '' : ' is-unavailable'}${isAddition ? ' is-addition' : ''}`;

            const formattedPrice = formatCOP(item.precio);

            const main = document.createElement('button');
            main.type = 'button';
            main.className = 'menu-item__main';
            main.setAttribute('aria-label', `Ver ${item.nombre}, ${formattedPrice}`);
            main.addEventListener('click', () => handlers.onOpen(item));

            const info = document.createElement('div');
            info.className = 'menu-item__info';

            const nameRow = document.createElement('div');
            nameRow.className = 'menu-item__name';
            nameRow.textContent = item.nombre;
            info.appendChild(nameRow);

            const showFeatured = Boolean(item.destacado && item.disponible);
            const hasOptions = Boolean(!isAddition && item.opciones && item.opciones.length);
            const showAdditionTag = Boolean(isAddition && item.disponible);
            if (showFeatured || hasOptions || showAdditionTag) {
                const sub = document.createElement('div');
                sub.className = `menu-item__sub${showAdditionTag ? ' menu-item__sub--addition' : ''}`;
                if (showFeatured) {
                    const feat = document.createElement('span');
                    feat.className = 'menu-item__featured';
                    feat.textContent = 'Recomendado';
                    sub.appendChild(feat);
                    if (showAdditionTag) {
                        sub.append(' · Disponible en platos');
                    } else if (hasOptions) {
                        sub.append(` · ${item.opciones.join(' · ')}`);
                    }
                } else if (showAdditionTag) {
                    sub.textContent = 'Disponible en platos';
                } else {
                    sub.textContent = item.opciones.join(' · ');
                }
                info.appendChild(sub);
            }

            main.append(createThumb(item), info);

            const right = document.createElement('div');
            right.className = 'menu-item__right';

            const price = document.createElement('span');
            price.className = 'menu-item__price';
            price.textContent = formattedPrice;
            right.appendChild(price);

            if (!item.disponible) {
                const sold = document.createElement('span');
                sold.className = 'menu-item__soldout';
                sold.textContent = 'Agotado hoy';
                right.appendChild(sold);
            } else if (!isAddition) {
                const add = document.createElement('button');
                add.type = 'button';
                add.className = 'menu-item__add';
                add.dataset.addId = item.id;
                add.textContent = '+';
                add.setAttribute('aria-label', `Agregar ${item.nombre} al pedido`);
                add.addEventListener('click', () => handlers.onQuickAdd(item));
                right.appendChild(add);
            }

            row.append(main, right);
            listWrap.appendChild(row);
        }

        section.append(heading, ornament, listWrap);
        containerEl.appendChild(section);
    }
}

export function renderError(containerEl, message, onRetry) {
    containerEl.replaceChildren();
    const box = document.createElement('div');
    box.className = 'empty-state';

    const p = document.createElement('p');
    p.textContent = message;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-accent';
    btn.textContent = 'Reintentar';
    btn.addEventListener('click', onRetry);

    box.append(p, btn);
    containerEl.appendChild(box);
}

/**
 * Hoja de detalle. onAdd(item, opcionElegida|null, cantidad, adiciones[]) se llama
 * al tocar "Agregar"; la hoja se cierra sola después.
 */
export function openDetailSheet(dialogEl, item, onAdd, availableAdditions = []) {
    const media = dialogEl.querySelector('#sheetMedia');
    const img = dialogEl.querySelector('#sheetImg');
    const cat = dialogEl.querySelector('#sheetCategory');
    const featured = dialogEl.querySelector('#sheetFeatured');
    const status = dialogEl.querySelector('#sheetStatus');
    const title = dialogEl.querySelector('#sheetTitle');
    const price = dialogEl.querySelector('#sheetPrice');
    const desc = dialogEl.querySelector('#sheetDesc');
    const optsWrap = dialogEl.querySelector('#sheetOptionsWrap');
    const optsLabel = dialogEl.querySelector('#sheetOptionsLabel');
    const optsBox = dialogEl.querySelector('#sheetOptions');
    const addsWrap = dialogEl.querySelector('#sheetAdditionsWrap');
    const addsBox = dialogEl.querySelector('#sheetAdditions');
    const orderBar = dialogEl.querySelector('#sheetOrder');
    const infoNotice = dialogEl.querySelector('#sheetInfoNotice');
    const qtyMinus = dialogEl.querySelector('#qtyMinus');
    const qtyPlus = dialogEl.querySelector('#qtyPlus');
    const qtyValue = dialogEl.querySelector('#qtyValue');
    const addBtn = dialogEl.querySelector('#addToCartBtn');

    const isAddition = isAdditionItem(item);

    cat.textContent = item.categoria;
    title.textContent = item.nombre;
    price.textContent = formatCOP(item.precio);
    if (featured) featured.hidden = !(item.destacado && item.disponible);
    status.hidden = item.disponible;

    // Foto completa; en adiciones sin foto se oculta el bloque para mantener la hoja limpia
    const safePhotoUrl = getSafeImageUrl(item?.foto_url);
    if (safePhotoUrl) {
        const cssPhotoUrl = safePhotoUrl.replace(/["'()\\]/g, ch => encodeURIComponent(ch));
        media.hidden = false;
        media.classList.remove('is-placeholder');
        img.src = safePhotoUrl;
        img.alt = item.nombre;
        media.style.setProperty('--photo-bg', `url("${cssPhotoUrl}")`);
        img.onerror = () => {
            if (isAddition) {
                media.hidden = true;
                media.style.removeProperty('--photo-bg');
            } else {
                media.classList.add('is-placeholder');
                media.style.removeProperty('--photo-bg');
            }
        };
    } else if (isAddition) {
        media.hidden = true;
        media.classList.remove('is-placeholder');
        media.style.removeProperty('--photo-bg');
        img.removeAttribute('src');
        img.alt = '';
        img.onerror = null;
    } else {
        media.hidden = false;
        media.classList.add('is-placeholder');
        media.style.removeProperty('--photo-bg');
        img.removeAttribute('src');
        img.alt = '';
        img.onerror = null;
    }

    if (item.descripcion) {
        desc.textContent = item.descripcion;
        desc.hidden = false;
    } else {
        desc.hidden = true;
    }

    // Adiciones: hoja solo informativa, sin stepper ni botón "Agregar"
    if (isAddition) {
        optsBox.replaceChildren();
        optsWrap.hidden = true;
        if (addsBox) addsBox.replaceChildren();
        if (addsWrap) addsWrap.hidden = true;
        if (orderBar) orderBar.hidden = true;
        if (infoNotice) infoNotice.hidden = false;
        qtyMinus.onclick = null;
        qtyPlus.onclick = null;
        addBtn.onclick = null;

        dialogEl.scrollTop = 0;
        dialogEl.showModal();
        dialogEl.focus({ preventScroll: true });
        return;
    }

    if (orderBar) orderBar.hidden = false;
    if (infoNotice) infoNotice.hidden = true;

    // Estado del pedido dentro de la hoja
    const options = item.opciones || [];
    const additionsList = item.disponible
        ? availableAdditions.filter(a => a && a.disponible)
        : [];
    let selected = options.length === 1 ? options[0] : null;
    const selectedAddIds = new Set();
    let qty = 1;

    const getSelectedAdditions = () =>
        additionsList
            .filter(a => selectedAddIds.has(String(a.id)))
            .map(a => ({
                id: String(a.id),
                nombre: a.nombre,
                precio: Number(a.precio) || 0
            }));

    const refresh = () => {
        qtyValue.textContent = String(qty);
        qtyMinus.disabled = qty <= 1;
        qtyPlus.disabled = qty >= MAX_QTY;

        const chosenAdditions = getSelectedAdditions();
        const additionsSum = chosenAdditions.reduce((sum, a) => sum + a.precio, 0);
        const unitPrice = (Number(item.precio) || 0) + additionsSum;

        if (!item.disponible) {
            addBtn.disabled = true;
            addBtn.textContent = 'Agotado hoy';
        } else if (options.length && !selected) {
            addBtn.disabled = true;
            addBtn.textContent = 'Elige una opción';
        } else {
            addBtn.disabled = false;
            addBtn.textContent = `Agregar · ${formatCOP(unitPrice * qty)}`;
        }

        optsBox.querySelectorAll('.option-chip').forEach(chip => {
            chip.setAttribute('aria-pressed', String(chip.dataset.option === selected));
        });

        if (addsBox) {
            addsBox.querySelectorAll('.option-chip').forEach(chip => {
                chip.setAttribute('aria-pressed', String(selectedAddIds.has(chip.dataset.additionId)));
            });
        }
    };

    optsBox.replaceChildren();
    if (options.length) {
        optsLabel.textContent = item.disponible ? 'Elige una opción' : 'Opciones disponibles';
        options.forEach(opt => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'option-chip';
            chip.dataset.option = opt;
            chip.textContent = opt;
            chip.disabled = !item.disponible;
            chip.addEventListener('click', () => {
                selected = opt;
                refresh();
            });
            optsBox.appendChild(chip);
        });
        optsWrap.hidden = false;
    } else {
        optsWrap.hidden = true;
    }

    if (addsBox && addsWrap) {
        addsBox.replaceChildren();
        if (additionsList.length) {
            additionsList.forEach(addition => {
                const addId = String(addition.id);
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'option-chip addition-chip';
                chip.dataset.additionId = addId;
                chip.setAttribute('aria-pressed', 'false');
                const compactPrice = formatCOP(addition.precio).replace(/\s/g, '');
                chip.textContent = `${addition.nombre} · +${compactPrice}`;
                chip.addEventListener('click', () => {
                    if (selectedAddIds.has(addId)) selectedAddIds.delete(addId);
                    else selectedAddIds.add(addId);
                    refresh();
                });
                addsBox.appendChild(chip);
            });
            addsWrap.hidden = false;
        } else {
            addsWrap.hidden = true;
        }
    }

    // onclick (no addEventListener): cada apertura reemplaza el manejador anterior
    qtyMinus.onclick = () => { qty = Math.max(1, qty - 1); refresh(); };
    qtyPlus.onclick = () => { qty = Math.min(MAX_QTY, qty + 1); refresh(); };
    addBtn.onclick = () => {
        if (!item.disponible || (options.length && !selected)) return;
        onAdd(item, selected, qty, getSelectedAdditions());
        dialogEl.close();
    };

    refresh();
    dialogEl.scrollTop = 0;
    dialogEl.showModal();
    dialogEl.focus({ preventScroll: true });
}

let toastTimer;
export function showToast(toastEl, text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
}
