/** Explain only recognised failures; do not expose raw database errors to coaches. */
export function playerProfileError(error: unknown) {
  const details = error as { message?: string; code?: string; status?: number; name?: string } | null;
  const message = String(details?.message ?? "");
  if (message.includes("PLAYER_NAME_AMBIGUOUS")) return "Гравець із таким ПІБ уже є в цій групі. Знайдіть його у списку гравців і відкрийте профіль, щоб перевірити або доповнити дані.";
  if (message.includes("PLAYER_CHANGED_RELOAD")) return "Профіль гравця вже змінився. Збережіть для себе введені правки, оновіть список гравців і відкрийте актуальний профіль.";
  if (message.includes("ACTIVE_GROUP_REQUIRED")) return "Ця група вже неактивна або недоступна для додавання гравців. Уточніть групу в адміністратора.";
  if (message.includes("ACTIVE_PLAYER_REQUIRED")) return "Гравець більше не належить до цієї групи або його профіль неактивний. Оновіть список гравців.";
  if (message.includes("PLAYER_NAME_REQUIRED")) return "Вкажіть ПІБ гравця: від 2 до 180 символів без зайвих пробілів на початку й у кінці.";
  if (message.includes("BIRTH_YEAR_DATE_MISMATCH")) return "Рік і повна дата народження не збігаються. Перевірте обидва поля.";
  if (message.includes("INVALID_BIRTH_DATE")) return "Перевірте дату й рік народження. Дата має бути не пізніше сьогоднішньої, а окремий рік — у межах 2000–2100.";
  if (message.includes("PLAYER_FIELD_TOO_LONG")) return "Скоротіть текст: амплуа — до 120 символів, провідна нога — до 40 символів.";
  if (details?.status === 401) return "Сеанс входу завершився. Збережіть для себе введені дані та увійдіть у застосунок повторно.";
  if (details?.code === "42501" || message.includes("Group access required")) return "Немає доступу до зміни гравців цієї групи. Перевірте вибрану групу та зверніться до адміністратора щодо призначення.";
  if (["22007", "22008"].includes(details?.code ?? "")) return "Перевірте повну дату народження: потрібна справжня календарна дата.";
  if (details?.code === "22P02") return "Некоректний формат даних. Перевірте заповнені поля та вибрану групу.";
  if (details?.status === 0 || /fetch|network|timeout|abort/i.test(`${details?.name ?? ""} ${message}`)) return "Не вдалося отримати відповідь сервера. Перевірте з’єднання та список гравців перед повторним збереженням.";
  return "Не вдалося підтвердити збереження. Введені дані залишилися у формі. Перевірте список гравців перед повторною спробою; якщо проблема повториться, повідомте адміністратора.";
}
