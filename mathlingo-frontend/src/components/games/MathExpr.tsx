// src/components/games/MathExpr.tsx
//
// Функция из контента в математической записи: «y = 2e^{−x}» вместо
// «y = 2*exp(-x)». Если строка не разбирается, показывается как есть.
import { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { expressionToTex } from '../../games/mathNotation';

const MathExpr = ({ expr, lhs = '' }: { expr: string; lhs?: string }) => {
    const html = useMemo(() => {
        const tex = expressionToTex(expr);
        return tex === null
            ? null
            : sanitizeHtml(katex.renderToString(lhs ? `${lhs} = ${tex}` : tex, { throwOnError: false }));
    }, [expr, lhs]);

    return html === null
        ? <span>{lhs ? `${lhs} = ${expr}` : expr}</span>
        : <span dangerouslySetInnerHTML={{ __html: html }} />;
};

export default MathExpr;
