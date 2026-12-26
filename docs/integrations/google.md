# Google: календарь и почта

Нужно для записи собеседований в Google Calendar. Этим же способом можно читать Gmail без коннектора Claude. Файлы `.ics` работают без Google.

## Проект Google Cloud

1. Создайте проект в [Google Cloud Console](https://console.cloud.google.com/projectcreate).
2. Включите [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com). Для чтения почты включите и [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com).
3. Откройте [Google Auth Platform](https://console.cloud.google.com/auth/overview), выберите тип External и оставьте режим **Testing**. Добавьте свою почту в список тестовых пользователей.
4. Создайте клиент OAuth типа **Web application**. Адрес перенаправления:

   ```text
   http://localhost:3000/api/google/callback
   ```

5. Впишите в `.env`:

   ```text
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

6. Выполните `docker compose up -d`, откройте «Настройки» и нажмите «Разрешить календарь».

Чтобы читать почту этим способом, укажите `MAIL_PROVIDER=google-oauth` и нажмите «Разрешить чтение почты».

## Права

| Функция | Право |
|---|---|
| Календарь | `calendar.events` |
| Почта | `gmail.readonly` |

Каждое право запрашивается отдельно. Событие создаётся после того, как вы увидели его точное содержимое и подтвердили. Участники не добавляются, приглашения не рассылаются.

## Ограничения

- В режиме Testing Google завершает доступ через 7 дней. Приложение покажет «войдите заново».
- Google предупредит, что приложение не проверено. Это ваше собственное приложение.
- «Отключить» отзывает доступ у Google и удаляет токены из базы.
