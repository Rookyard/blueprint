import { Info, Warning, WarningCircle } from '@phosphor-icons/react';
import type { Diagnostic, HoverInfo, ProjectPath, SymbolId } from '../../../../shared';
import { AboutCard } from '../../notes/public';
import { Pieces } from '../code/Row';
import { useTokens } from '../code/tokens';
import css from './Editor.module.css';

const SIGNS = { error: WarningCircle, warning: Warning, hint: Info } as const;
export const signOf = (problem: Diagnostic) => SIGNS[problem.severity];

export function HoverCard({
  path,
  info,
  symbolId,
  problems,
}: {
  path: ProjectPath;
  info: HoverInfo | null;
  symbolId: SymbolId | null;
  problems: Diagnostic[];
}) {
  return (
    <div className={`${css.card} selectable`}>
      {problems.map((problem) => {
        const Sign = signOf(problem);
        return (
          <p
            key={`${problem.message}${problem.range.start.line}:${problem.range.start.column}`}
            className={css.cardProblem}
            data-tone={problem.severity}
          >
            <Sign size={15} aria-hidden="true" />
            <span>
              {problem.message}{' '}
              <small>
                {problem.source}
                {problem.code ? ` ${problem.code}` : ''}
              </small>
            </span>
          </p>
        );
      })}
      {info?.code && (
        <TypeLine path={info.codePath ?? path} code={info.code} isRule={info.codePath !== undefined} />
      )}
      {info?.doc && <p className={`${css.cardDoc} voice`}>{info.doc}</p>}
      {symbolId && (
        <div className={css.cardAbout} data-about-shown="">
          <AboutCard target={{ symbolId }} />
        </div>
      )}
    </div>
  );
}
function TypeLine({ path, code, isRule }: { path: ProjectPath; code: string; isRule: boolean }) {
  const lines = useTokens(path, code);
  return (
    <pre className={css.cardCode} data-rule={isRule}>
      {lines.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines of one type never move
        <span key={index}>
          {index > 0 && '\n'}
          <Pieces line={line} />
        </span>
      ))}
    </pre>
  );
}
