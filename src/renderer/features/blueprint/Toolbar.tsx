/** Where you are, find a box, only what changed, and the list. */
import {
  ArrowLeft,
  CaretDown,
  ClockCounterClockwise,
  ListBullets,
  TreeStructure,
} from '@phosphor-icons/react';
import { Fragment, type RefObject } from 'react';
import type { ConnectedAgent, Moment } from '../../../shared';
import { Button, Choice, IconButton, Menu, type MenuItem, sayWhen, Working } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import { Find } from './Find';
import type { Live } from './live';
import type { Atlas } from './model/atlas';
import { type Crumb, PROJECT, type Scope, saySince, scopeFor, scopeKey } from './model/scope';
import css from './Toolbar.module.css';

interface Props {
  crumbs: Crumb[];
  scope: Scope;
  atlas: Atlas;
  reach: number;
  onReach: (reach: number) => void;
  onGo: (scope: Scope, select?: string | null) => void;
  onBack?: () => void;
  asList: boolean;
  onList: (on: boolean) => void;
  findRef: RefObject<HTMLInputElement | null>;
  moments: readonly Moment[];
  agents: ConnectedAgent[];
  elsewhere: Live['elsewhere'];
}
export function Toolbar(props: Props) {
  const { crumbs, scope, atlas, reach, onReach, onGo, onBack, asList, onList, findRef, elsewhere } = props;
  const backKeys = useKeysOf('go.back');
  const changedOnly = scope.at === 'changed';
  const away = elsewhere[0];
  return (
    <div className={css.bar}>
      <nav className={css.crumbs} aria-label="Where you are in the blueprint">
        {onBack && <IconButton icon={ArrowLeft} label="Back" keys={backKeys} size="s" onClick={onBack} />}
        <ol>
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1;
            return (
              <Fragment key={scopeKey(crumb.scope)}>
                {i > 0 && <li className={css.joint} aria-hidden="true" />}
                <li className={css.crumb} data-last={last || undefined}>
                  {last ? (
                    <span aria-current="page" title={crumb.label}>
                      {crumb.label}
                    </span>
                  ) : (
                    <button type="button" title={crumb.label} onClick={() => onGo(crumb.scope)}>
                      {crumb.label}
                    </button>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>
      {away && (
        <button type="button" className={css.away} onClick={() => onGo(scopeFor(away.target, atlas))}>
          <span style={{ background: away.color }} aria-hidden="true" />
          <span className={css.awayText}>
            {away.name} is in {away.what}
          </span>
          <Working kind="write" color={away.color} />
        </button>
      )}
      <div className={css.tools}>
        {scope.at === 'box' && !asList && (
          <div className={css.steps}>
            <Choice
              label="How many steps around this box to show"
              value={String(reach)}
              onChange={(value) => onReach(Number(value))}
              options={[
                { value: '1', label: '1 step' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
              ]}
            />
          </div>
        )}
        <Find atlas={atlas} inputRef={findRef} onGo={onGo} />
        <Menu align="end" items={() => changedItems(props)}>
          <Button
            look="quiet"
            className={css.changed}
            data-on={changedOnly || undefined}
            aria-label="What changed"
          >
            <ClockCounterClockwise size={15} weight={changedOnly ? 'fill' : 'regular'} aria-hidden="true" />
            <span>What changed</span>
            <CaretDown size={11} aria-hidden="true" />
          </Button>
        </Menu>
        <IconButton
          icon={asList ? TreeStructure : ListBullets}
          label={asList ? 'Show as a picture' : 'Show as a list'}
          onClick={() => onList(!asList)}
        />
      </div>
    </div>
  );
}

function changedItems({ scope, moments, agents, onGo }: Props): MenuItem[] {
  const since = scope.at === 'changed' ? scope.since : null;
  const items: MenuItem[] = [
    { label: 'Everything', checked: since === null, run: () => since && onGo(PROJECT) },
    {
      label: 'Changed today',
      checked: since?.kind === 'today',
      run: () => onGo({ at: 'changed', since: { kind: 'today' } }),
    },
    {
      label: 'Changed by you',
      checked: since?.kind === 'you',
      run: () => onGo({ at: 'changed', since: { kind: 'you' } }),
    },
    ...agents.map(
      (agent): MenuItem => ({
        label: saySince({ kind: 'agent', agentId: agent.id, name: agent.name }),
        checked: since?.kind === 'agent' && since.agentId === agent.id,
        run: () => onGo({ at: 'changed', since: { kind: 'agent', agentId: agent.id, name: agent.name } }),
      }),
    ),
  ];
  const recent = moments.slice(0, 6);
  if (recent.length > 0) {
    items.push('divider', { heading: 'Since a point on the timeline' });
    const seen = new Set<string>();
    for (const m of recent) {
      const title = m.title.length > 38 ? `${m.title.slice(0, 37)}…` : m.title;
      const label = `${title}, ${sayWhen(m.at)}`;
      if (seen.has(label)) continue;
      seen.add(label);
      items.push({
        label,
        checked: since?.kind === 'moment' && since.momentId === m.id,
        run: () => onGo({ at: 'changed', since: { kind: 'moment', momentId: m.id, at: m.at, title } }),
      });
    }
  }
  return items;
}
