// Поле списка группы: вставить текстом или выбрать CSV-файл.
import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { decodeList } from '../../features/roles/rosterFile';
import { FIELD } from './common';

const MAX_BYTES = 200_000;

export default function ListInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const { t } = useTranslation('studentPlatform');
    const [tooBig, setTooBig] = useState(false);

    const read = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setTooBig(file.size > MAX_BYTES);
        if (file.size <= MAX_BYTES) onChange(decodeList(await file.arrayBuffer()));
    };

    return (
        <div className="space-y-2">
            <label className="block text-sm font-bold">
                {t('roster.list')}
                <textarea className={`${FIELD} mt-1 py-2 font-normal`} rows={5} value={value} data-testid="roster-text"
                    placeholder={t('roster.example')} onChange={(e) => onChange(e.target.value)} />
            </label>
            <label className="block text-sm">
                <span className="font-bold">{t('roster.file')}</span>
                <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={read} data-testid="roster-file"
                    className="mt-1 block min-h-11 w-full min-w-0 text-sm" />
            </label>
            {tooBig && <p role="alert" className="text-sm text-cardinal dark:text-red-400">{t('roster.tooBig')}</p>}
        </div>
    );
}
