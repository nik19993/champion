# Зображення воротарського каталогу

Чотири окремі зображення створені вбудованим image_gen як редагування
наданих користувачем зображень, які були попередньо переглянуті.
Оригінальні вкладення не перезаписувалися. Після перевірки результатів
виконано лише зменшення до 1000×1000 та кодування WebP для застосунку.
Тексти, ціни й розміри відображаються в інтерфейсі, а не вбудовані у фото.

Спільний промпт:

> Use case: precise-object-edit. Asset type: square ecommerce product catalogue photograph for a Ukrainian football club app. Edit the attached reference screenshot into a clean, crisp, photorealistic catalogue image on a plain white background, with soft neutral studio lighting, subtle contact shadow, generous safe margins and the original product centred. Remove ALL screenshot interface, edit buttons, filmstrip thumbnails, surrounding captions, promotional poster text, carpet and unrelated background. Preserve the goalkeeper glove product's actual silhouette, visible construction, proportions, seam lines, colour pattern and existing GK SAVE branding faithfully; do not redesign, add features, change markings, invent a different palm or create extra views. No price, no size labels, no headings, no watermarks. Output one square image, visually consistent with a professional sports shop catalogue.

Додаткові інструкції для моделей:

- Cyclone grip: retain the single white, neon yellow and black glove and its open white wrist strap as shown in the upper product area, same orientation, removing the screenshot below it. Preserve the distinctive swirling black and neon yellow backhand pattern.
- First grip: retain the two white gloves with sparse neon yellow accents and black GK SAVE symbols in their original orientations and the supplied white straps below them. Keep the simple design different from the swirling Cyclone and claw-shaped Prime designs. Do not invent additional accessories.
- Prime grip: retain only the two white gloves in the photograph, one showing its plain white palm and the other showing its long neon yellow and black claw-shaped backhand details, preserving their exact visible orientations. Omit the pouch and loose straps to focus the catalogue photo on the gloves. Do not invent a new angle or alter the number or arrangement of the coloured backhand elements.
- WILDSAVE: faithfully extract the one glove shown in the centre of this illustrated promotional poster: black goalkeeper glove with vivid purple angular shards, turquoise geometric accents, fine turquoise polygon patterns, and a black wrist closure marked GK SAVE. Preserve the actual depicted design. Do not add a second glove or invent its palm. Remove all poster slogans and icons, retain only branding physically on the glove. Make the same design clearly legible on the white catalogue background.

Файли у застосунку:

- public/equipment/gksave-cyclone.webp
- public/equipment/gksave-first.webp
- public/equipment/gksave-prime.webp
- public/equipment/gksave-wildsave.webp
