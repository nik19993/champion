export interface AnnouncementText { title: string; body: string; }

export function announcementTitle(text: string) {
  return Array.from(text.trim().split(/\r?\n/u)[0]).slice(0, 120).join('');
}

/** Keep legacy separate headings when reading or editing an older announcement. */
export function announcementText({ title, body }: AnnouncementText) {
  const text = body.trim();
  const heading = title.trim();
  return !heading || heading === announcementTitle(text) || heading === text
    ? text : `${heading}\n${text}`;
}

export function announcementError(error: unknown) {
  const message = String((error as { message?: string })?.message ?? '');
  if (message.includes('ANNOUNCEMENT_CHANGED')) return 'Оголошення вже оновлено. Оновіть дані та перегляньте актуальний текст.';
  if (message.includes('ANNOUNCEMENT_UNAVAILABLE')) return 'Оголошення вже недоступне або ви більше не є його адресатом.';
  if (message.includes('MFA_REQUIRED')) return 'Потрібен підтверджений доступ адміністратора.';
  return 'Збереження не підтверджено. Перевірте з’єднання та повторіть спробу.';
}
