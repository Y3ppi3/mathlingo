// src/features/cookies/externalFonts.ts
//
// Шрифт Nunito с Google Fonts подключается ТОЛЬКО после согласия на
// категорию externalFonts. Раньше <link> стоял в index.html и запрос к
// Google уходил при первом же открытии страницы.
//
// CSP не меняется: style-src и font-src уже разрешают fonts.googleapis.com
// и fonts.gstatic.com, а <link> вставляется из собственного скрипта.

export const FONT_LINK_ID = 'ml-external-font';
export const FONT_STYLESHEET_URL =
    'https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&display=swap';
const PRECONNECT_IDS = ['ml-external-font-pc1', 'ml-external-font-pc2'];

export function isExternalFontEnabled(doc: Document = document): boolean {
    return !!doc.getElementById(FONT_LINK_ID);
}

export function enableExternalFont(doc: Document = document): void {
    if (isExternalFontEnabled(doc)) return;
    const pc1 = doc.createElement('link');
    pc1.id = PRECONNECT_IDS[0];
    pc1.rel = 'preconnect';
    pc1.href = 'https://fonts.googleapis.com';
    const pc2 = doc.createElement('link');
    pc2.id = PRECONNECT_IDS[1];
    pc2.rel = 'preconnect';
    pc2.href = 'https://fonts.gstatic.com';
    pc2.crossOrigin = 'anonymous';
    const link = doc.createElement('link');
    link.id = FONT_LINK_ID;
    link.rel = 'stylesheet';
    link.href = FONT_STYLESHEET_URL;
    doc.head.append(pc1, pc2, link);
}

/**
 * Отзыв согласия: убираем стили шрифта — интерфейс сразу переходит на
 * системный шрифт, новых запросов к Google не будет. Уже загруженный файл
 * шрифта браузер может держать в кеше до перезагрузки — это не новый запрос.
 */
export function disableExternalFont(doc: Document = document): void {
    for (const id of [FONT_LINK_ID, ...PRECONNECT_IDS]) doc.getElementById(id)?.remove();
}
