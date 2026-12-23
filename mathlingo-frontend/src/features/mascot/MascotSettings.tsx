// src/features/mascot/MascotSettings.tsx
//
// Раздел «Мой Чубзик» в настройках профиля.
//
// Черновик (draft) отделён от сохранённого вида: превью и миниатюры
// показывают черновик, остальные Чубзики на странице — сохранённый вид, пока
// ученик не нажмёт «Сохранить». Эмоция и движение превью — только для
// просмотра, в аккаунт не сохраняются. Ошибка сохранения — сообщение и
// повтор; провайдер сам откатывает вид к прежнему.
//
// Палитры и стили — нативные радиогруппы: стрелки, Tab, касание и экранные
// дикторы работают без дополнительного кода.
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import Chubzik from '../../components/mascot/Chubzik';
import {
    DEFAULT_APPEARANCE, MASCOT_EXPRESSIONS, MASCOT_MOTIONS, MASCOT_PALETTES, MASCOT_STYLES,
    type MascotExpression, type MascotMotion,
} from '../../components/mascot/catalog';
import { useMascotPreferences } from './mascotPreferencesContext';
import type { MascotAppearance } from './appearanceContext';

const same = (a: MascotAppearance, b: MascotAppearance) =>
    a.palette === b.palette && a.style === b.style && a.animations === b.animations;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export default function MascotSettings() {
    const { t } = useTranslation('mascot');
    const { appearance, save, canSave } = useMascotPreferences();
    const [draft, setDraft] = useState<MascotAppearance>(appearance);
    const [emotion, setEmotion] = useState<MascotExpression>('happy');
    const [motion, setMotion] = useState<MascotMotion>('wave');
    const [replay, setReplay] = useState(0);
    const [state, setState] = useState<SaveState>('idle');
    const ids = { palette: useId(), style: useId(), emotion: useId(), motion: useId(), anim: useId() };
    const dirty = !same(draft, appearance);

    // Пришёл другой сохранённый вид (вход с другого устройства, смена
    // аккаунта) и черновик не трогали — показываем его.
    const [base, setBase] = useState(appearance);
    useEffect(() => {
        if (!same(base, appearance)) {
            if (same(draft, base)) setDraft(appearance);
            setBase(appearance);
        }
    }, [appearance, base, draft]);

    const update = (patch: Partial<MascotAppearance>) => {
        setDraft((d) => ({ ...d, ...patch }));
        if (state === 'saved' || state === 'error') setState('idle');
    };

    const onSave = async () => {
        setState('saving');
        try {
            await save(draft);
            setState('saved');
        } catch {
            setState('error');
        }
    };

    const optionClass = (checked: boolean) =>
        `relative flex flex-col items-center gap-1 rounded-2xl border-2 p-2 text-xs font-bold cursor-pointer transition-colors
         focus-within:ring-4 focus-within:ring-brand/30 ${checked
            ? 'border-brand bg-brand/5 text-brand-dark dark:text-brand-light'
            : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:border-brand/40'}`;

    return (
        <section className="mt-6 card-soft p-6" aria-labelledby="mascot-settings-title" data-testid="mascot-settings">
            <h2 id="mascot-settings-title" className="text-lg font-extrabold text-gray-900 dark:text-white mb-1 flex items-center gap-2">
                <Chubzik form="icon" size={24} decorative palette={appearance.palette} style={appearance.style} still />
                {t('settings.title')}
            </h2>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-5">{t('settings.intro')}</p>

            <div className="grid gap-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
                {/* Превью */}
                <div className="flex flex-col items-center gap-3 rounded-2xl bg-gray-50 dark:bg-slate-800/60 p-4 md:sticky md:top-24 self-start">
                    <Chubzik
                        key={replay}
                        palette={draft.palette}
                        style={draft.style}
                        emotion={emotion}
                        motion={motion}
                        animate={draft.animations}
                        size={180}
                        label={t('settings.previewLabel')}
                        className="max-w-full h-auto"
                    />
                    <div className="text-center text-xs text-gray-500 dark:text-slate-400" aria-live="polite">
                        {t(`styles.${draft.style}`)} · {t(`palettes.${draft.palette}`)}
                    </div>
                    <div className="w-full grid gap-2">
                        <label htmlFor={ids.emotion} className="text-xs font-bold text-gray-600 dark:text-slate-300">{t('settings.previewEmotion')}</label>
                        <select id={ids.emotion} value={emotion} onChange={(e) => setEmotion(e.target.value as MascotExpression)}
                            data-testid="mascot-preview-emotion"
                            className="w-full rounded-xl border-2 border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm">
                            {MASCOT_EXPRESSIONS.map((e) => <option key={e} value={e}>{t(`expressions.${e}`)}</option>)}
                        </select>
                        <label htmlFor={ids.motion} className="text-xs font-bold text-gray-600 dark:text-slate-300">{t('settings.previewMotion')}</label>
                        <select id={ids.motion} value={motion} onChange={(e) => { setMotion(e.target.value as MascotMotion); setReplay((n) => n + 1); }}
                            data-testid="mascot-preview-motion"
                            className="w-full rounded-xl border-2 border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm">
                            {MASCOT_MOTIONS.map((m) => <option key={m} value={m}>{t(`motions.${m}`)}</option>)}
                        </select>
                        <button type="button" onClick={() => setReplay((n) => n + 1)}
                            className="mt-1 inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-gray-200 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-gray-600 dark:text-slate-300 hover:border-brand/40">
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> {t('settings.replay')}
                        </button>
                        <p className="text-[11px] leading-snug text-gray-400 dark:text-slate-500">{t('settings.previewNote')}</p>
                    </div>
                </div>

                <div className="min-w-0 space-y-5">
                    <fieldset>
                        <legend id={ids.palette} className="text-sm font-bold text-gray-900 dark:text-white mb-2">{t('settings.palette')}</legend>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2" data-testid="mascot-palettes">
                            {MASCOT_PALETTES.map((p) => (
                                <label key={p} className={optionClass(draft.palette === p)}>
                                    <input type="radio" name={ids.palette} value={p} checked={draft.palette === p}
                                        onChange={() => update({ palette: p })} className="sr-only"
                                        aria-label={t('settings.paletteOption', { name: t(`palettes.${p}`) })} />
                                    <Chubzik form="icon" palette={p} style={draft.style} size={44} still decorative />
                                    <span className="text-center leading-tight break-words hyphens-auto w-full">{t(`palettes.${p}`)}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset>
                        <legend className="text-sm font-bold text-gray-900 dark:text-white mb-2">{t('settings.style')}</legend>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="mascot-styles">
                            {MASCOT_STYLES.map((s) => (
                                <label key={s} className={optionClass(draft.style === s)}>
                                    <input type="radio" name={ids.style} value={s} checked={draft.style === s}
                                        onChange={() => update({ style: s })} className="sr-only"
                                        aria-label={t('settings.styleOption', { name: t(`styles.${s}`) })} />
                                    <Chubzik palette={draft.palette} style={s} size={64} still decorative />
                                    <span className="text-center leading-tight break-words hyphens-auto w-full">{t(`styles.${s}`)}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <label htmlFor={ids.anim} className="flex items-start justify-between gap-4 cursor-pointer">
                        <span>
                            <span className="block text-sm font-bold text-gray-900 dark:text-white">{t('settings.animations')}</span>
                            <span className="block text-xs text-gray-400 dark:text-slate-500">{t('settings.animationsHint')}</span>
                        </span>
                        <input id={ids.anim} type="checkbox" checked={draft.animations} data-testid="mascot-animations"
                            onChange={(e) => update({ animations: e.target.checked })}
                            className="mt-1 h-5 w-5 flex-shrink-0 accent-brand" />
                    </label>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button type="button" onClick={onSave} disabled={!dirty || !canSave || state === 'saving'}
                            data-testid="mascot-save"
                            className="btn-3d bg-brand hover:bg-brand-dark border-brand-deep text-white text-sm px-4 py-2 disabled:opacity-50 disabled:cursor-not-allowed">
                            {state === 'saving' ? t('settings.saving') : t('settings.save')}
                        </button>
                        {dirty && (
                            <button type="button" onClick={() => { setDraft(appearance); setState('idle'); }}
                                data-testid="mascot-discard"
                                className="rounded-xl px-3 py-2 text-sm font-bold text-gray-500 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800">
                                {t('settings.discard')}
                            </button>
                        )}
                        <button type="button" onClick={() => update({ ...DEFAULT_APPEARANCE })}
                            disabled={same(draft, DEFAULT_APPEARANCE)} data-testid="mascot-reset"
                            className="rounded-xl px-3 py-2 text-sm font-bold text-gray-500 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-40">
                            {t('settings.reset')}
                        </button>
                    </div>
                    <div aria-live="polite" className="min-h-[1.25rem] text-sm" data-testid="mascot-status">
                        {state === 'error' && (
                            <span className="text-cardinal dark:text-red-400 font-semibold">
                                {t('settings.error')}{' '}
                                <button type="button" onClick={onSave} className="underline font-bold" data-testid="mascot-retry">{t('settings.retry')}</button>
                            </span>
                        )}
                        {state === 'saved' && !dirty && <span className="text-feather-shade dark:text-feather font-semibold">{t('settings.saved')}</span>}
                        {state !== 'error' && dirty && <span className="text-gray-500 dark:text-slate-400">{t('settings.unsaved')}</span>}
                    </div>
                </div>
            </div>
        </section>
    );
}
