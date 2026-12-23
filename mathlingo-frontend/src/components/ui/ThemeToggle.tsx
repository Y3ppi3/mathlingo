// src/components/ui/ThemeToggle.tsx — оставлен для прежних мест использования;
// сам выбор — общий SchemeSwitch (src/appearance, docs/APPEARANCE.md).
import SchemeSwitch from '../../appearance/SchemeSwitch';

export default function ThemeToggle({ isCompact = false }: { isCompact?: boolean }) {
    return <SchemeSwitch labels={!isCompact} />;
}
