import type { UniformCatalogItem, UniformRequest, UniformRequestItem, UniformStatus } from './types.ts';

export const UNIFORM_SIZES = ['3XS', 'XXS', 'XS', 'S', 'M', 'L'];
export const UNIFORM_IMAGE_KEYS = ['match-shirt', 'shorts', 'socks', 'cotton-shirt', 'windbreaker', 'training-suit', 'travel-suit', 'backpack', 'gloves-cyclone', 'gloves-first', 'gloves-prime', 'gloves-wildsave'];
export type UniformCategory = 'general' | 'goalkeeper';
export const UNIFORM_CATEGORIES: Array<{ value: UniformCategory; label: string }> = [
  { value: 'general', label: 'Для польових гравців' }, { value: 'goalkeeper', label: 'Для воротарів' },
];

export function uniformCategory(item: Pick<UniformCatalogItem, 'category'>): UniformCategory {
  return item.category === 'goalkeeper' ? 'goalkeeper' : 'general';
}

export interface UniformLineDraft {
  key: string;
  itemId?: string;
  catalogId: string;
  size: string;
  color: string;
  quantity: string;
  number: string;
  surname: string;
  addSurname: boolean;
}

export function money(value: number | null | undefined) {
  return value == null ? 'Ціна уточнюється' : `${new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 }).format(value)} грн`;
}

function cents(value: number | null | undefined) { return value == null ? null : Math.round(Number(value) * 100); }

export function uniformItemName(item: UniformRequestItem) {
  return item.item_name || item.uniform_catalog_items?.name || 'Позиція форми';
}

export function uniformTotals(items: readonly UniformRequestItem[]) {
  let equipment = 0, printing = 0, unknown = false;
  for (const item of items) {
    const price = cents(item.unit_price);
    if (price == null) unknown = true;
    equipment += item.quantity * (price ?? 0);
    if (item.print_number != null) {
      const numberPrice = cents(item.number_print_price);
      if (numberPrice == null) unknown = true;
      printing += item.quantity * (numberPrice ?? 0);
    }
    if (item.surname_print) printing += item.quantity * (cents(item.surname_print_price) ?? 0);
  }
  return { equipment: equipment / 100, printing: printing / 100, total: (equipment + printing) / 100, unknown };
}

export function orderDraftLines(items: readonly UniformRequestItem[]): UniformLineDraft[] {
  return items.map(item => ({ key: item.id ?? crypto.randomUUID(), itemId: item.id, catalogId: item.catalog_item_id, size: item.size,
    color: item.color ?? '', quantity: String(item.quantity), number: item.print_number == null ? '' : String(item.print_number),
    surname: item.surname_print ?? '', addSurname: Boolean(item.surname_print) }));
}

export function draftUniformItems(lines: UniformLineDraft[], catalog: UniformCatalogItem[], existing: UniformRequestItem[] = []): UniformRequestItem[] {
  return lines.map(line => {
    const entry = catalog.find(item => item.id === line.catalogId);
    const old = existing.find(item => item.id === line.itemId);
    if (old && !entry?.is_active) return old;
    return { catalog_item_id: line.catalogId, item_name: entry?.name ?? 'Позиція', size: line.size, color: line.color,
      quantity: /^\d+$/.test(line.quantity) ? Number(line.quantity) : 0, unit_price: entry?.unit_price,
      print_number: /^\d+$/.test(line.number) ? Number(line.number) : null, surname_print: line.addSurname ? line.surname.trim() : null,
      number_print_price: entry?.number_print_price, surname_print_price: entry?.surname_print_price ?? 0, uniform_catalog_items: entry };
  });
}

export function validateUniformDraft(lines: UniformLineDraft[], catalog: UniformCatalogItem[], submit: boolean) {
  if (submit && !lines.length) return 'Оберіть хоча б одну позицію форми.';
  for (const line of lines) {
    const entry = catalog.find(item => item.id === line.catalogId);
    if (!entry || !entry.is_active) continue; // Existing retired items are checked by the server.
    const name = entry.name;
    if (!/^\d{1,2}$/.test(line.quantity) || Number(line.quantity) < 1) return `${name}: кількість має бути від 1 до 99.`;
    if (submit && (!line.color || !line.size)) return `${name}: оберіть колір і розмір.`;
    if (line.number && (!/^\d{1,2}$/.test(line.number))) return `${name}: номер має бути від 0 до 99.`;
    if (submit && line.addSurname && !line.surname.trim()) return `${name}: введіть прізвище для нанесення або зніміть цю позначку.`;
  }
  return null;
}

export function procurementSummary(orders: Pick<UniformRequest, 'status' | 'uniform_request_items'>[], catalogId = 'all') {
  const map = new Map<string, { key: string; name: string; color: string; size: string; quantity: number; equipment: number; unknown: boolean }>();
  for (const order of orders) {
    if (order.status !== 'requested') continue;
    for (const item of order.uniform_request_items ?? []) {
      if (catalogId !== 'all' && item.catalog_item_id !== catalogId) continue;
      const key = JSON.stringify([item.catalog_item_id, item.color, item.size]);
      const row = map.get(key) ?? { key, name: uniformItemName(item), color: item.color ?? '', size: item.size, quantity: 0, equipment: 0, unknown: false };
      row.quantity += item.quantity; row.equipment += (cents(item.unit_price) ?? 0) * item.quantity;
      row.unknown ||= item.unit_price == null;
      map.set(key, row);
    }
  }
  return [...map.values()].map(row => ({ ...row, equipment: row.equipment / 100 })).sort((a, b) => `${a.name} ${a.color} ${a.size}`.localeCompare(`${b.name} ${b.color} ${b.size}`, 'uk', { numeric: true }));
}

export function uniformError(error: unknown) {
  const code = String((error as { message?: string })?.message ?? '');
  const messages: Record<string, string> = {
    UNIFORM_ITEM_REQUIRED: 'Оберіть хоча б одну позицію форми.',
    UNIFORM_SIZE_COLOR_REQUIRED: 'Оберіть колір і розмір кожної позиції.',
    UNIFORM_INVALID_QUANTITY: 'Кількість має бути цілим числом від 1 до 99.',
    UNIFORM_INVALID_NUMBER: 'Ігровий номер має бути від 0 до 99.',
    UNIFORM_INVALID_PRINT: 'Перевірте номер і прізвище для нанесення.',
    UNIFORM_ORDER_LOCKED: 'Замовлення вже опрацьовує адміністратор. Зміни узгодьте з ним.',
    UNIFORM_ORDER_CHANGED: 'Замовлення змінилося. Оновіть дані перед збереженням; ваша чернетка залишиться на пристрої.',
    UNIFORM_PRICE_CHANGED: 'Каталог або ціна змінилися. Оновіть каталог і перевірте суму перед надсиланням.',
    UNIFORM_CATALOG_CHANGED: 'Каталог змінився. Оновіть його і перевірте вибрані речі.',
    UNIFORM_RETIRED_ITEM_CHANGED: 'Приховану позицію можна залишити без змін або прибрати із заявки.',
    UNIFORM_DUPLICATE_ITEM: 'Є дві однакові позиції. Об’єднайте їх, збільшивши кількість.',
    UNIFORM_PRINT_PRICE_REQUIRED: 'Вкажіть ціну нанесення номера. Якщо воно включене у вартість, явно вкажіть 0 грн.',
    UNIFORM_DRAFT_REQUIRES_COACH: 'Тренер повинен завершити чернетку та надіслати заявку.',
    UNIFORM_INCOMPLETE_ORDER: 'У заявці бракує речей, кольорів, розмірів або цін.',
    UNIFORM_FORM_UPDATED: 'Форму замовлення оновлено. Оновіть сторінку застосунку.',
    UNIFORM_PERMISSION_DENIED: 'Ця група вам більше не призначена. Оновіть список груп.',
    UNIFORM_INVALID_PRICE: 'Перевірте вказані ціни екіпірування та нанесення.',
    MFA_REQUIRED: 'Потрібне підтвердження захищеного доступу адміністратора.',
  };
  return Object.entries(messages).find(([key]) => code.includes(key))?.[1] ?? 'Збереження не підтверджено. Перевірте з’єднання й повторіть цю саму спробу.';
}

export function hasIssuedUniform(value: { status: string } | { status: string }[] | null | undefined) {
  return (Array.isArray(value) ? value : value ? [value] : []).some(order => order.status === 'issued');
}

export interface UniformRosterOrder {
  id: string;
  status: UniformStatus;
  uniform_request_items?: Array<{
    catalog_item_id: string;
    item_name?: string;
    quantity: number;
    uniform_catalog_items?: { name: string } | null;
  }>;
}

/** One dot per issued product type, independent of quantities, variants and repeat orders. */
export function uniformRosterSummary(value: UniformRosterOrder | UniformRosterOrder[] | null | undefined) {
  const orders = Array.isArray(value) ? value : value ? [value] : [];
  const issued = new Map<string, { id: string; name: string }>();
  let hasPending = false, hasIssued = false;
  for (const order of orders) {
    if (order.status === 'requested' || order.status === 'preparing') hasPending = true;
    if (order.status !== 'issued') continue;
    hasIssued = true;
    for (const item of order.uniform_request_items ?? []) {
      if (!item.catalog_item_id || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
      issued.set(item.catalog_item_id, { id: item.catalog_item_id, name: item.item_name || item.uniform_catalog_items?.name || 'Позиція форми' });
    }
  }
  return { hasPending, hasIssued, issuedPositions: [...issued.values()].sort((a, b) => a.name.localeCompare(b.name, 'uk-UA')) };
}
