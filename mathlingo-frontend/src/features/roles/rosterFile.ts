// Файл списка группы и таблица личных ссылок (docs/ROLES.md).
import type { PersonalLink } from '../../api/teacherApi';

/** CSV из Excel бывает в windows-1251: если это не UTF-8, читаем так. */
export function decodeList(bytes: ArrayBuffer): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1251').decode(bytes);
    }
}

// Ячейка, начинающаяся с =+-@, открылась бы в таблице как формула.
const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

/** CSV со ссылками; BOM — чтобы Excel распознал UTF-8. */
export function linksCsv(links: PersonalLink[], origin: string, header: [string, string, string]): string {
    const rows = [header, ...links.map((l) => [l.name ?? '', l.email, `${origin}/join#code=${l.code}`])];
    return `\ufeff${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
