import type { CSSProperties } from 'react';
import { money, uniformItemName, uniformTotals } from '@/lib/domain/uniform';
import type { UniformRequestItem } from '@/lib/domain/types';

// Crops of the glare-restored catalogue. One cached WebP retains all product variants.
const PHOTO_WIDTH = 1672;
const PHOTO_HEIGHT = 941;
const crops: Record<string, [number, number, number, number]> = {
  'match-shirt': [122, 185, 164, 195], 'match-shirt:black': [405, 195, 151, 193],
  shorts: [138, 379, 125, 138], 'shorts:yellow': [427, 388, 112, 133],
  socks: [116, 518, 141, 176], 'socks:black': [394, 522, 143, 173],
  'cotton-shirt': [661, 202, 173, 196], windbreaker: [658, 467, 164, 196],
  'training-suit': [904, 205, 150, 445], 'travel-suit': [1378, 219, 176, 447], backpack: [1176, 217, 145, 187],
};
const glovePhotos: Record<string, string> = {
  'gloves-cyclone': '/equipment/gksave-cyclone.webp',
  'gloves-first': '/equipment/gksave-first.webp',
  'gloves-prime': '/equipment/gksave-prime.webp',
  'gloves-wildsave': '/equipment/gksave-wildsave.webp',
};

export function UniformProductImage({ imageKey, color, name }: { imageKey?: string | null; color?: string; name: string }) {
  const photo = glovePhotos[imageKey ?? ''];
  if (photo) return <div className="uniform-product-art uniform-glove-art" role="img" aria-label={name}
    style={{ aspectRatio: '1', maxWidth: 'var(--uniform-art-max-height, 150px)', backgroundImage: `url(${photo})`, backgroundSize: 'contain', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }} />;
  const variant = imageKey === 'match-shirt' && color === 'Чорний' ? ':black' : imageKey === 'shorts' && color === 'Жовтий' ? ':yellow' : imageKey === 'socks' && color === 'Чорний' ? ':black' : '';
  const crop = crops[`${imageKey}${variant}`] ?? crops[imageKey ?? ''];
  if (!crop) return <div className="uniform-art-placeholder" aria-hidden="true">♧</div>;
  const [x, y, width, height] = crop;
  const style: CSSProperties = { aspectRatio: `${width}/${height}`, maxWidth: `calc(var(--uniform-art-max-height, 150px) * ${width / height})`, backgroundImage: 'url(/equipment/champion-catalog-2026-clear.webp)',
    backgroundSize: `${PHOTO_WIDTH / width * 100}% ${PHOTO_HEIGHT / height * 100}%`, backgroundPosition: `${x / (PHOTO_WIDTH - width) * 100}% ${y / (PHOTO_HEIGHT - height) * 100}%` };
  return <div className="uniform-product-art" role="img" aria-label={`${name}${color ? ` · ${color}` : ''}`} style={style} />;
}

export function UniformItemDetails({ items }: { items: UniformRequestItem[] }) {
  const total = uniformTotals(items);
  const equipmentUnknown = items.some(item => item.unit_price == null);
  const knownEquipment = items.some(item => item.unit_price != null);
  return <div className="uniform-order-details">{items.map((item, index) => <div className="uniform-detail-line" key={item.id ?? index}>
    <div><b>{uniformItemName(item)}</b><span>{item.color || 'Колір не обрано'} · {item.size || 'Розмір не обрано'} · <b>{item.quantity} шт.</b></span>
      {item.print_number != null && <strong className="uniform-print">Нанести №{item.print_number}</strong>}
      {item.surname_print && <strong className="uniform-print">Прізвище: {item.surname_print}</strong>}
      {item.print_number != null && <small>Номер: {money(item.number_print_price)} за одиницю</small>}
      {item.surname_print && <small>Прізвище: {money(item.surname_print_price)} за одиницю</small>}
    </div><span>{item.quantity} × {money(item.unit_price)}</span>
  </div>)}<div className="uniform-total"><span>{equipmentUnknown && knownEquipment ? 'Відома вартість екіпірування' : 'Екіпірування'}: <b>{money(equipmentUnknown && !knownEquipment ? null : total.equipment)}</b></span>{total.printing > 0 && <span>Нанесення: {money(total.printing)}</span>}<strong>{total.unknown ? 'Попередня сума' : 'Разом'}: {money(total.unknown && total.total === 0 ? null : total.total)}</strong>{total.unknown && <small>Остаточна сума буде відома після уточнення всіх цін екіпірування та нанесення.</small>}</div></div>;
}
