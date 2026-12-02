# Перевірка 0.2.46 — 1 грудня 2026 року

У картках гравців тренера та адміністратора замінено загальний напис
про відсутність виданої форми на фактичний стан. Без надісланих заявок
показано «Форми не замовляв»; надіслана заявка або підготовка дає напис
«Форма замовлена». Чернетка не вважається замовленням.

Видачу позначено словом «Форма» та маленькими зеленими кружечками:
по одному за кожний вид виданого екіпірування. Кількість одиниць,
варіанти кольору/розміру та повторні видачі того самого каталожного
товару не збільшують число кружечків. Назви виданих речей і кількість
доступні у підказці та засобам читання екрана. Нова заявка видима також
поруч із раніше виданою формою. Старий запис видачі без позицій не
перетворюється на твердження «не замовляв» і не створює вигаданих
кружечків. Дані обох списків містять позиції замовлення; повернення
у вкладку списку гравців перечитує збережений стан.

Для каталогу використано ретуш наданого користувачем фото: прибрано
відблиски на футболці, шортах і решті поверхні. Новий атлас
public/equipment/champion-catalog-2026-clear.webp має розмір 1672×941
піксель і 206062 байти. Це один спільний кешований WebP для 11
варіантів зображень. Початкове фото збережене окремо. Оновлено межі
кадрів; пропорції костюмів більше не стискаються при обмеженні висоти.
Ціни, каталог та замовлення в базі не змінювалися; міграцій немає.
Ретуш виконано вбудованим генератором зображень; WebP отримано лише
перекодуванням PNG, без додаткової зміни вмісту.

Пройшли 238 модульних тестів, 21 нова браузерна перевірка списку
та реального збереження/перечитування форми, 30 попередніх перевірок
замовлення та видачі, TypeScript, lint нових модулів і production build.
У admin-groups.tsx залишається попереднє попередження lint щодо
metricsRequest у незміненому завантаженні метрик. Перевірено ширини
320, 390, 768 та 1280 пікселів, усі 11 варіантів зображень і їхні
пропорції. Розрахунки та браузерна перевірка використовують синтетичних
гравців і локальні відповіді API, без робочих облікових записів.

## Запит ретушування

Use case: precise-object-edit. Asset type: source photograph used for product thumbnails in the Champion football club equipment catalogue. EDIT THE PROVIDED IMAGE, do not redesign it. Restore this exact 1280x720 photograph of three catalogue posters: remove all white specular reflections and glare on the paper, especially across the lower right of the yellow match shirt, the black shorts below it, the yellow shorts and the black socks. Reconstruct only the obscured cloth texture using the adjacent material. Improve clarity, edge definition, neutral exposure and readable product detail gently. Preserve the exact product designs, yellow and black colours, small brand and club marks, the shirt number 23, every printed price and Ukrainian word, all poster edges and every object's original location and scale. Do not add products, printing, numbers, labels or details that are not in the input. Keep the entire original photograph's camera framing, perspective, and exact 16:9 canvas aspect ratio; do not crop, straighten, recenter, zoom or rearrange anything because existing application thumbnails use these original coordinates. Output a clean high-resolution restoration at 2560x1440 or greater in the identical composition. Keep ordinary diffuse fabric shading, remove only bright white glare. No glossy highlights or reflected light streaks on the garments. No aesthetic redesign.
