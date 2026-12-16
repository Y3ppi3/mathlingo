// Полнота переводов: одинаковые ключи во всех языках, одинаковые
// плейсхолдеры, все формы множественного числа, которых требует язык
// (Intl.PluralRules), и отсутствие пустых строк.
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from './locales';
import { NAMESPACES } from './config';

type Tree = { [k: string]: string | Tree };
const files = import.meta.glob<Tree>('./locales/*/*.json', { eager: true, import: 'default' });

function load(locale: string, ns: string): Tree | undefined {
    return files[`./locales/${locale}/${ns}.json`];
}

function flatten(tree: Tree, prefix = ''): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(tree)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (typeof v === 'string') out[key] = v;
        else Object.assign(out, flatten(v, key));
    }
    return out;
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const baseKey = (k: string) => k.replace(PLURAL_SUFFIX, '');
const placeholders = (s: string) => [...s.matchAll(/{{\s*(\w+)/g)].map((m) => m[1]).sort();

describe.each(NAMESPACES)('namespace %s', (ns) => {
    const ru = flatten(load('ru', ns) ?? {});
    const ruBases = new Set(Object.keys(ru).map(baseKey));
    const ruPluralBases = new Set(Object.keys(ru).filter((k) => PLURAL_SUFFIX.test(k)).map(baseKey));

    it('есть в русском', () => {
        expect(Object.keys(ru).length).toBeGreaterThan(0);
    });

    it.each(SUPPORTED_LOCALES)('%s: те же ключи, плейсхолдеры и формы', (locale) => {
        const tree = load(locale, ns);
        expect(tree, `${locale}/${ns}.json`).toBeDefined();
        const tr = flatten(tree!);
        const bases = new Set(Object.keys(tr).map(baseKey));
        expect([...ruBases].filter((b) => !bases.has(b)), 'отсутствуют').toEqual([]);
        expect([...bases].filter((b) => !ruBases.has(b)), 'лишние').toEqual([]);

        const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
        for (const b of ruPluralBases) {
            for (const c of categories) {
                expect(tr[`${b}_${c}`], `${locale}:${ns}.${b}_${c}`).toBeTruthy();
            }
        }

        for (const [k, v] of Object.entries(tr)) {
            expect(v.trim(), `${locale}:${ns}.${k} пустая`).not.toBe('');
            const ruValue = ru[k] ?? ru[`${baseKey(k)}_other`] ?? ru[baseKey(k)];
            expect(placeholders(v), `${locale}:${ns}.${k}`).toEqual(placeholders(ruValue));
        }
    });
});

describe('нет переводов, которые никто не загрузит', () => {
    it('каждый файл — поддерживаемый язык и известное пространство имён', () => {
        for (const path of Object.keys(files)) {
            const [, locale, file] = path.match(/^\.\/locales\/([^/]+)\/(.+)\.json$/)!;
            expect(SUPPORTED_LOCALES as readonly string[]).toContain(locale);
            expect(NAMESPACES as readonly string[]).toContain(file);
        }
    });
});
