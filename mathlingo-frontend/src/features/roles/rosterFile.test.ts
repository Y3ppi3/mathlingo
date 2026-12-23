import { describe, expect, it } from 'vitest';
import { decodeList, linksCsv } from './rosterFile';

const bytes = (list: number[]) => new Uint8Array(list).buffer;

describe('decodeList', () => {
    it('читает UTF-8, в том числе с BOM', () => {
        expect(decodeList(new TextEncoder().encode('\ufeffИван;i@x.ru').buffer as ArrayBuffer)).toBe('Иван;i@x.ru');
    });
    it('читает windows-1251 из Excel', () => {
        expect(decodeList(bytes([0xc8, 0xe2, 0xe0, 0xed, 0x3b, 0x69]))).toBe('Иван;i');
    });
});

describe('linksCsv', () => {
    it('экранирует кавычки и не даёт имени стать формулой', () => {
        const csv = linksCsv([{ email: 'a@x.ru', name: '=HYPERLINK("x")', code: 'abc' }], 'https://m.example', ['Имя', 'Почта', 'Ссылка']);
        expect(csv).toContain(`"'=HYPERLINK(""x"")";"a@x.ru";"https://m.example/join#code=abc"`);
        expect(csv.startsWith('\ufeff"Имя";')).toBe(true);
    });
});
