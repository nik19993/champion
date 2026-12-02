import { uniformRosterSummary, type UniformRosterOrder } from '@/lib/domain/uniform';

export function PlayerUniformStatus({ orders }: { orders?: UniformRosterOrder | UniformRosterOrder[] | null }) {
  const { hasPending, hasIssued, issuedPositions } = uniformRosterSummary(orders);
  const count = issuedPositions.length;
  const description = count ? `Форма: видано ${count} поз. — ${issuedPositions.map(item => item.name).join(', ')}` : 'Форма: видачу позначено, позиції не уточнено';
  return <span className="player-uniform-status">
    {hasIssued && <span className="player-uniform-issued" role="img" aria-label={description} title={description}>
      <span aria-hidden="true">Форма</span>
      {count > 0 && <span className="player-uniform-dots" aria-hidden="true">{issuedPositions.map(item => <span className="player-uniform-dot" key={item.id} title={item.name} />)}</span>}
    </span>}
    {hasPending ? <span className="player-uniform-pending">Форма замовлена</span> : !hasIssued && <span className="player-uniform-none">Форми не замовляв</span>}
  </span>;
}
