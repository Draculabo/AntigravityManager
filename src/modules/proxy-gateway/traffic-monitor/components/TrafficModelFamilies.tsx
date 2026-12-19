import { Fragment, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { sumBy } from 'lodash-es';
import { useTranslation } from 'react-i18next';
import { getQuotaModelFamilyId } from '@/modules/cloud-account/renderer';
import type { TrafficUsageResult } from '../combined-traffic-data';
import { LocalTrafficBadge } from './LocalTrafficBadge';

type ModelRow = TrafficUsageResult['models']['rows'][number];

function toggleFamily(current: ReadonlySet<string>, id: string) {
  const next = new Set(current);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

export function TrafficModelFamilies({
  rows,
  local,
  renderRow,
}: {
  rows: ModelRow[];
  local: boolean;
  renderRow: (row: ModelRow) => ReactNode;
}) {
  const { i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const families = new Map<string, ModelRow[]>();
  for (const row of rows) {
    const family = row.key && getQuotaModelFamilyId(row.key);
    const id = JSON.stringify([local || Boolean(row.local), family]);
    const members = families.get(id);
    if (members) {
      members.push(row);
    } else {
      families.set(id, [row]);
    }
  }

  return Array.from(families, ([id, members]) => {
    const first = members[0];
    if (!first.key || members.length === 1) {
      return <Fragment key={id}>{renderRow(first)}</Fragment>;
    }
    const open = expanded.has(id);
    return (
      <Fragment key={id}>
        <tr className="border-border/60 bg-muted/25 border-t font-medium">
          <th scope="row" className="px-4 py-2 text-start">
            <button
              type="button"
              className="focus-visible:outline-ring flex items-center gap-1.5 rounded-sm"
              aria-expanded={open}
              onClick={() => setExpanded((current) => toggleFamily(current, id))}
            >
              <ChevronRight
                aria-hidden="true"
                className={open ? 'size-3.5 rotate-90' : 'size-3.5'}
              />
              {getQuotaModelFamilyId(first.key)} ({number.format(members.length)})
              {(local || first.local) && <LocalTrafficBadge />}
            </button>
          </th>
          {/* A request can span several model variants. Only attempts and their usage add up. */}
          <td className="px-3 py-2 text-end">—</td>
          <td className="px-3 py-2 text-end">
            {number.format(sumBy(members, (row) => row.inputTokens + row.outputTokens))}
          </td>
          <td className="px-3 py-2 text-end">{number.format(sumBy(members, 'attempts'))}</td>
          <td className="px-3 py-2 text-end">
            <ModelCost rows={members} />
          </td>
        </tr>
        {open && members.map(renderRow)}
      </Fragment>
    );
  });
}

export function ModelCost({ rows }: { rows: ModelRow[] }) {
  const { i18n } = useTranslation();
  if (
    !rows.every(
      (row) =>
        row.attempts > 0 &&
        row.pricedAttempts === row.attempts &&
        row.estimatedCostUsd !== undefined,
    )
  ) {
    return <>—</>;
  }
  return (
    <>
      {new Intl.NumberFormat(i18n.language, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 8,
      }).format(sumBy(rows, 'estimatedCostUsd'))}
    </>
  );
}
