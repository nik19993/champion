import type { CSSProperties } from 'react';
import { money, uniformItemName, uniformTotals } from '@/lib/domain/uniform';
import type { UniformRequestItem } from '@/lib/domain/types';

// Display crops of the supplied catalogue photograph; one cached original asset.
const crops: Record<string, [number, number, number, number]> = {
  'match-shirt': [93, 143, 127, 146], 'match-shirt:black': [305, 149, 122, 149],
  shorts: [108, 291, 97, 106], 'shorts:yellow': [312, 300, 93, 96],
  socks: [90, 398, 124, 140], 'socks:black': [300, 400, 111, 132],
  'cotton-shirt': [504, 155, 131, 149], windbreaker: [494, 357, 138, 153],
  'training-suit': [688, 163, 146, 340], 'travel-suit': [1053, 169, 145, 337], backpack: [892, 162, 127, 148],
};

export function UniformProductImage({ imageKey, color, name }: { imageKey?: string | null; color?: string; name: string }) {
  const variant = imageKey === 'match-shirt' && color === 'Чорний' ? ':black' : imageKey === 'shorts' && color === 'Жовтий' ? ':yellow' : imageKey === 'socks' && color === 'Чорний' ? ':black' : '';
  const crop = crops[`${imageKey}${variant}`] ?? crops[imageKey ?? ''];
  if (!crop) return <div className="uniform-art-placeholder" aria-hidden="true">♧</div>;
  const [x, y, width, height] = crop;
  const style: CSSProperties = { aspectRatio: `${width}/${height}`, backgroundImage: 'url(/equipment/champion-catalog-2026.webp)',
    backgroundSize: `${1280 / width * 100}% ${720 / height * 100}%`, backgroundPosition: `${x / (1280 - width) * 100}% ${y / (720 - height) * 100}%` };
  return <div className="uniform-product-art" role="img" aria-label={`${name}${color ? ` · ${color}` : ''}`} style={style} />;
}

export function UniformItemDetails({ items }: { items: UniformRequestItem[] }) {
  const total = uniformTotals(items);
  return <div className="uniform-order-details">{items.map((item, index) => <div className="uniform-detail-line" key={item.id ?? index}>
    <div><b>{uniformItemName(item)}</b><span>{item.color || 'Колір не обрано'} · {item.size || 'Розмір не обрано'} · <b>{item.quantity} шт.</b></span>
      {item.print_number != null && <strong className="uniform-print">Нанести №{item.print_number}</strong>}
      {item.surname_print && <strong className="uniform-print">Прізвище: {item.surname_print}</strong>}
      {item.print_number != null && <small>Номер: {money(item.number_print_price)} за одиницю</small>}
      {item.surname_print && <small>Прізвище: {money(item.surname_print_price)} за одиницю</small>}
    </div><span>{item.quantity} × {money(item.unit_price)}</span>
  </div>)}<div className="uniform-total"><span>Екіпірування: <b>{money(total.equipment)}</b></span>{total.printing > 0 && <span>Нанесення: {money(total.printing)}</span>}<strong>{total.unknown ? 'Попередня сума' : 'Разом'}: {money(total.total)}</strong>{total.unknown && <small>Не включає нанесення номера, вартість якого ще уточнюється.</small>}</div></div>;
}
