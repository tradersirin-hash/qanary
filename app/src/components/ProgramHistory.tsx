import { useState } from 'react';
import { t, type Key } from '../copy';
import { ATLAS, type Program } from '../data/atlas';
import { Link, PATHS } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { typeName } from './atlasFacts';
import { changeKinds, changeText, programName, type ChangeKind } from './atlasMap';

const FILTERS: ['all' | ChangeKind, Key][] = [
  ['all', 'histAll'],
  ['redeployed', 'histRedeployed'],
  ['authority', 'histAuthority'],
  ['signers', 'histSigners'],
];
/** How many programs the list opens with. */
const FIRST = 8;

/** The programs something changed on come first, otherwise in the order of the data. */
const BY_CHANGE = [...ATLAS.programs].sort((a, b) => changeKinds(b).length - changeKinds(a).length);

/** A program, its link to a scan and what changed on it between the two reads. */
export function RecordName({ program, id }: { program: Program; id?: string }) {
  return (
    <div>
      <Link id={id} to={`${PATHS.home}${addressHash(program.id)}`} className="q-record-name">
        <span className="sr-only">{t('atlasOpenScan')}: </span>
        {programName(program)} <span aria-hidden>↗</span>
      </Link>
      <small>{changeText(program)}</small>
    </div>
  );
}

/** Every program of the Atlas with what changed since the earlier read. Facts only: a change is not a warning. */
export function ProgramHistory() {
  const [filter, setFilter] = useState<'all' | ChangeKind>('all');
  const [all, setAll] = useState(false);
  const items = filter === 'all' ? BY_CHANGE : BY_CHANGE.filter((p) => changeKinds(p).includes(filter));
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <div className="q-panel mt-6">
      <div className="q-panelhead">
        <h3 className="q-h2">{t('histTitle')}</h3>
        <span role="status" className="q-token">
          {items.length === 1 ? t('atlasProgram') : t('atlasPrograms', { n: items.length })}
        </span>
      </div>
      <div className="q-actions">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => {
              setFilter(key);
              setAll(false);
            }}
            className="q-action q-action-small"
          >
            {t(label)}
          </button>
        ))}
      </div>
      <p className="q-note mt-4">{t('histNote')}</p>
      <ul className="mt-2">
        {shown.map((p) => (
          <li key={p.id} className="q-record">
            <RecordName program={p} />
            <span className="q-token">
              {typeName(p.control)}
              {p.control.evidence === 'inferred' && ` · ${t('atlasInferred')}`}
            </span>
          </li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button type="button" onClick={() => setAll(true)} className="q-action mt-4">
          {t('histMore', { n: items.length })}
        </button>
      )}
    </div>
  );
}
