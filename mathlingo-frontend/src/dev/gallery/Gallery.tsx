// src/dev/gallery/Gallery.tsx
//
// Галерея Чубзика V2 для разработки и ревью дизайна. Рисует ТОТ ЖЕ рендерер,
// что приложение (components/mascot/Chubzik): все выражения, движения,
// реквизит, палитры, стили и упрощённую иконку. Ничего не сохраняет и не
// обращается к API. В продакшен-сборку не входит (см. gallery.html).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Chubzik from '../../components/mascot/Chubzik';
import {
    MASCOT_ACTIVITIES, MASCOT_EXPRESSIONS, MASCOT_MOTIONS, MASCOT_PALETTES, MASCOT_STYLES,
    type MascotPalette, type MascotStyle,
} from '../../components/mascot/catalog';
import { changeLocale } from '../../i18n/config';
import { SUPPORTED_LOCALES, type Locale } from '../../i18n/locales';

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <figure className="flex flex-col items-center gap-1 rounded-2xl border border-gray-200 dark:border-gray-700 p-2">
            {children}
            <figcaption className="text-[11px] text-center leading-tight text-gray-600 dark:text-gray-300">{label}</figcaption>
        </figure>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-8">
            <h2 className="mb-3 text-lg font-extrabold">{title}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">{children}</div>
        </section>
    );
}

export default function Gallery() {
    const { t } = useTranslation('mascot');
    const [palette, setPalette] = useState<MascotPalette>('classic');
    const [style, setStyle] = useState<MascotStyle>('classic');
    const [animate, setAnimate] = useState(true);
    const [size, setSize] = useState(112);
    const [dark, setDark] = useState(false);
    const [locale, setLocale] = useState<Locale>('ru');
    const common = { palette, style, animate, size, decorative: true } as const;

    return (
        <div className={dark ? 'bg-gray-900 text-white min-h-screen' : 'bg-white text-gray-900 min-h-screen'}>
            <div className="mx-auto max-w-7xl p-6">
                <h1 className="text-2xl font-extrabold">Чубзик V2 — галерея рендерера</h1>
                <p className="text-sm text-gray-500">Только для разработки. Тот же компонент, что в приложении.</p>

                <div className="sticky top-0 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-inherit p-3 text-sm">
                    <label>{t('settings.palette')}{' '}
                        <select value={palette} onChange={(e) => setPalette(e.target.value as MascotPalette)} className="text-gray-900">
                            {MASCOT_PALETTES.map((p) => <option key={p} value={p}>{t(`palettes.${p}`)}</option>)}
                        </select>
                    </label>
                    <label>{t('settings.style')}{' '}
                        <select value={style} onChange={(e) => setStyle(e.target.value as MascotStyle)} className="text-gray-900">
                            {MASCOT_STYLES.map((s) => <option key={s} value={s}>{t(`styles.${s}`)}</option>)}
                        </select>
                    </label>
                    <label><input type="checkbox" checked={animate} onChange={(e) => setAnimate(e.target.checked)} /> {t('settings.animations')}</label>
                    <label><input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} /> тёмный фон</label>
                    <label>размер <input type="range" min={32} max={240} value={size} onChange={(e) => setSize(+e.target.value)} /> {size}px</label>
                    <select value={locale} onChange={(e) => { const l = e.target.value as Locale; setLocale(l); void changeLocale(l); }} className="text-gray-900">
                        {SUPPORTED_LOCALES.map((l) => <option key={l} value={l}>{l}</option>)}
                    </select>
                </div>

                <Section title={`Выражения (${MASCOT_EXPRESSIONS.length})`}>
                    {MASCOT_EXPRESSIONS.map((e) => <Cell key={e} label={`${t(`expressions.${e}`)} · ${e}`}><Chubzik {...common} emotion={e} /></Cell>)}
                </Section>
                <Section title={`Движения (${MASCOT_MOTIONS.length})`}>
                    {MASCOT_MOTIONS.map((m) => <Cell key={m} label={`${t(`motions.${m}`)} · ${m}`}><Chubzik {...common} motion={m} /></Cell>)}
                </Section>
                <Section title={`Реквизит (${MASCOT_ACTIVITIES.length})`}>
                    {MASCOT_ACTIVITIES.map((a) => <Cell key={a} label={`${t(`activities.${a}`)} · ${a}`}><Chubzik {...common} activity={a} /></Cell>)}
                </Section>
                <Section title={`Палитры (${MASCOT_PALETTES.length})`}>
                    {MASCOT_PALETTES.map((p) => <Cell key={p} label={`${t(`palettes.${p}`)} · ${p}`}><Chubzik {...common} palette={p} /></Cell>)}
                </Section>
                <Section title={`Стили (${MASCOT_STYLES.length})`}>
                    {MASCOT_STYLES.map((s) => <Cell key={s} label={`${t(`styles.${s}`)} · ${s}`}><Chubzik {...common} style={s} /></Cell>)}
                </Section>
                <Section title="Иконка (шапка, favicon): 16 · 24 · 32 · 48 · 96">
                    {MASCOT_PALETTES.map((p) => (
                        <Cell key={p} label={p}>
                            <div className="flex items-end gap-1">
                                {[16, 24, 32, 48, 96].map((s) => <Chubzik key={s} form="icon" palette={p} style={style} size={s} still decorative />)}
                            </div>
                        </Cell>
                    ))}
                </Section>
            </div>
        </div>
    );
}
