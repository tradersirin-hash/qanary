import { useId, type ReactNode } from 'react';
import { t } from '../copy';
import { RECORD } from '../data/qday';
import { CANARY_CLUSTER, VAULT_CLUSTER } from '../lib/constants';
import { Link, PATHS } from '../lib/router';
import { DotList, rich } from './ui';
import { ACTION_LINE, controllerMissing, priorityLine, type ActionId, type ActionPlan } from './verdict';

const LINK = 'font-medium text-canary hover:underline';
const record = () => t('helpRecord', { bits: RECORD.bits, target: RECORD.targetBits });

/** A collapsed "What can I do?" answer under an exposed-wallet verdict. */
function HelpDetails({ items }: { items: ReactNode[] }) {
  return (
    <details className="mt-4 rounded-xl border border-line bg-ink/40 p-4">
      <summary className="cursor-pointer text-sm font-medium text-fg">{t('helpTitle')}</summary>
      <ul className="mt-3 space-y-2 text-sm leading-6 text-fg-muted">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2.5">
            <span aria-hidden className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** One action line. The watch line carries the canary and vault links, and names the cluster the canary runs on. */
function actionLine(id: ActionId): ReactNode {
  if (id !== 'walletWatch') return t(ACTION_LINE[id]);
  return rich(CANARY_CLUSTER === 'mainnet' ? 'helpSolWatchLive' : ACTION_LINE.walletWatch, {
    canary: (
      <Link to={PATHS.bounty} className={LINK}>
        {t('helpCanaryLink')}
      </Link>
    ),
    vault: (
      <Link to={PATHS.vault} className={LINK}>
        {t('helpVaultLink')}
      </Link>
    ),
    vaultCluster: VAULT_CLUSTER,
  });
}

/** "What to do today" on every Solana result (R10, R54, R55, R57): the priority in words, then the action lines. On an
 *  authority card the lines are for whoever controls it, and a line for its holders and users follows. All of it is
 *  in neutral colours: the words alone carry the priority. */
export function SolanaActions({ plan }: { plan: ActionPlan }) {
  const id = useId();
  const lines = plan.lines.map(actionLine);
  const forTeam = plan.audience === 'team' && plan.priority !== 'none' && lines.length > 0;
  return (
    <section aria-labelledby={id} className="mt-4 rounded-xl border border-line bg-ink/40 p-4">
      <h3 id={id} className="text-sm font-medium text-fg">
        {t('actTitle')}
      </h3>
      <div className="mt-2 space-y-2 text-sm leading-6 text-fg-muted">
        <p>{plan.walletCalm ? t('helpSolCalm') : t(priorityLine(plan))}</p>
        {forTeam ? (
          <>
            <p className="font-medium text-fg">{t('actForController')}</p>
            <DotList items={lines} />
            <p>
              <span className="font-medium text-fg">{t('actForUser')}</span> {t(controllerMissing(plan) ? 'actUserPartial' : 'actUser')}
            </p>
          </>
        ) : (
          lines.length > 0 && <DotList items={lines} />
        )}
      </div>
    </section>
  );
}

export function EvmWalletHelp() {
  return <HelpDetails items={[`${t('helpEvmCalm')} ${record()}`, t('helpEvmWhy'), t('helpEvmMove')]} />;
}
