// src/appearance/AppearanceSettings.tsx — раздел «Оформление» (профиль ученика;
// в админке — то же окно из шапки). Всё выбирается из фиксированных списков
// реестра; превью нарисованы статично, чтобы не включать стиль до выбора.
import { Check, FlaskConical, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppearance } from './context';
import SchemeSwitch from './SchemeSwitch';
import { ACCENTS, STYLES, type Accent, type StyleId } from './registry';

// Мини-превью стиля: фон, карточка и кнопка — только чтобы различить стили.
const PREVIEW: Record<StyleId, { page: string; card: React.CSSProperties; btn: React.CSSProperties }> = {
    classic: { page: '#f3f4f6', card: { background: '#fff', border: '2px solid #e5e7eb', borderRadius: 12, boxShadow: '0 2px 0 #e5e7eb' }, btn: { borderRadius: 8, borderBottom: '3px solid rgb(0 0 0 / .25)' } },
    glass: { page: 'linear-gradient(135deg,#c7d2fe,#bae6fd)', card: { background: 'rgb(255 255 255 / .6)', border: '1px solid rgb(255 255 255 / .8)', borderRadius: 12, boxShadow: '0 6px 16px -8px rgb(15 23 42 / .3)' }, btn: { borderRadius: 999 } },
    soft: { page: '#eef0f5', card: { background: '#f3f4f8', borderRadius: 16, boxShadow: '5px 5px 10px #d1d5db, -5px -5px 10px #ffffff' }, btn: { borderRadius: 12, boxShadow: '0 4px 8px -4px rgb(15 23 42 / .4)' } },
    minimal: { page: '#fff', card: { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8 }, btn: { borderRadius: 6 } },
};

function Toggle({ checked, onChange, label, desc, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc: string; testId: string }) {
    return (
        <div className="flex items-center justify-between gap-4 py-2">
            <div>
                <div className="text-sm font-bold text-gray-900 dark:text-white">{label}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{desc}</div>
            </div>
            <button type="button" role="switch" aria-checked={checked} aria-label={label} data-testid={testId}
                    onClick={() => onChange(!checked)}
                    className={`relative h-6 w-12 flex-shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-800 ${checked ? 'bg-brand' : 'bg-gray-300 dark:bg-gray-600'}`}>
                <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-7' : 'left-1'}`} />
            </button>
        </div>
    );
}

export default function AppearanceSettings() {
    const { t } = useTranslation('common');
    const { appearance, setAppearance, reset, scope } = useAppearance();
    const where = scope === 'guest' ? t('appearance.savedDevice') : t('appearance.savedAccount');
    return (
        <div className="space-y-6" data-testid="appearance-settings">
            <div>
                <div className="mb-2 text-sm font-bold text-gray-900 dark:text-white">{t('appearance.scheme')}</div>
                <SchemeSwitch labels />
            </div>

            <fieldset>
                <legend className="mb-2 text-sm font-bold text-gray-900 dark:text-white">{t('appearance.style')}</legend>
                <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(9.5rem,1fr))]">
                    {STYLES.map(({ id, experimental }) => {
                        const active = appearance.style === id;
                        const p = PREVIEW[id];
                        return (
                            <button key={id} type="button" aria-pressed={active} data-style-option={id}
                                    onClick={() => setAppearance({ style: id })}
                                    className={`rounded-xl border-2 p-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-800 ${active ? 'border-brand' : 'border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-500'}`}>
                                <div aria-hidden="true" className="flex h-16 items-center justify-center rounded-lg p-2" style={{ background: p.page }}>
                                    <div className="flex w-full flex-col gap-1.5 p-2" style={p.card}>
                                        <div className="h-1.5 w-3/4 rounded bg-gray-300" />
                                        <div className="h-3 w-1/2 bg-brand" style={p.btn} />
                                    </div>
                                </div>
                                <div className="mt-2 flex items-center gap-1 text-sm font-semibold text-gray-900 dark:text-white">
                                    {active && <Check className="h-4 w-4 text-brand" aria-hidden="true" />}
                                    {t(`appearance.styles.${id}`)}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">{t(`appearance.styleDesc.${id}`)}</div>
                                {experimental && (
                                    <span className="mt-1 inline-flex max-w-full items-center gap-1 break-words rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                                        <FlaskConical className="h-3 w-3" aria-hidden="true" />{t('appearance.experimental')}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </fieldset>

            <fieldset>
                <legend className="mb-2 text-sm font-bold text-gray-900 dark:text-white">{t('appearance.accent')}</legend>
                <div className="flex flex-wrap gap-2">
                    {(Object.keys(ACCENTS) as Accent[]).map((id) => {
                        const active = appearance.accent === id;
                        return (
                            <button key={id} type="button" aria-pressed={active} data-accent-option={id}
                                    onClick={() => setAppearance({ accent: id })}
                                    className={`inline-flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-sm font-semibold text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 dark:text-gray-100 dark:focus-visible:ring-offset-gray-800 ${active ? 'border-gray-900 dark:border-white' : 'border-gray-200 dark:border-gray-700'}`}>
                                <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ background: `rgb(${ACCENTS[id]})` }}>
                                    {active && <Check className="h-3.5 w-3.5" />}
                                </span>
                                {t(`appearance.accents.${id}`)}
                            </button>
                        );
                    })}
                </div>
            </fieldset>

            <div className="divide-y divide-gray-100 dark:divide-gray-700">
                <Toggle testId="appearance-reduce-motion" checked={appearance.motion === 'reduced'}
                        onChange={(v) => setAppearance({ motion: v ? 'reduced' : 'system' })}
                        label={t('appearance.reduceMotion')} desc={t('appearance.reduceMotionDesc')} />
                <Toggle testId="appearance-reduce-transparency" checked={appearance.transparency === 'reduced'}
                        onChange={(v) => setAppearance({ transparency: v ? 'reduced' : 'system' })}
                        label={t('appearance.reduceTransparency')} desc={t('appearance.reduceTransparencyDesc')} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500 dark:text-gray-400">
                <span>{where}</span>
                <button type="button" onClick={reset} data-testid="appearance-reset"
                        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-semibold text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-gray-200 dark:hover:bg-gray-700">
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />{t('appearance.reset')}
                </button>
            </div>
        </div>
    );
}
