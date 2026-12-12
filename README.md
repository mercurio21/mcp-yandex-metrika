# mcp-yandex-metrika

MCP-сервер Яндекс Метрики для агентов: счётчики, отчёты (таблица, динамика, сравнение, дерево), Logs API (сырые визиты и хиты), цели, сегменты, фильтры, примечания, офлайн-конверсии, доступы. 34 инструмента `metrika_*`; изменяющие помечены `readOnlyHint: false`, удаление — `destructiveHint: true`.

## Как это работает
- Stateless MCP по HTTP (JSON, без SSE) в Yandex Cloud Function за API Gateway. Шлюз нужен, чтобы заголовки дошли до функции.
- Ключей на сервере нет. Каждый агент хранит свой OAuth-токен Яндекс ID в BYOK роутера; он приходит в заголовке `X-Yandex-Oauth-Token` (значение с `OAuth `/`Bearer ` или без). Для прямого использования принимается и `Authorization: OAuth <token>`.
- Токен Яндекс ID, не Yandex Cloud: API Метрики не принимает IAM-токены и API-ключи.
- Ошибки Метрики (429-квоты, неверный токен, тяжёлый отчёт) переводятся в текст для агента: можно ли повторять и через сколько. Запросы не повторяются автоматически.

## Токен
1. Создать приложение на https://oauth.yandex.ru/ с правами «Яндекс.Метрика»: `metrika:read` (чтение), `metrika:write` (цели, фильтры, сегменты, офлайн-конверсии), `metrika:offline_data` при необходимости.
2. Получить токен: `https://oauth.yandex.ru/authorize?response_type=token&client_id=<ClientID>`.
3. Сохранить в роутере в поле `X-Yandex-Oauth-Token`.

## Квоты Метрики
5000 запросов в сутки на пользователя, 200 запросов к отчётам за 5 минут, не больше 3 параллельных, 30 запросов в секунду с IP (Logs API — 10).

## Разработка
```
npm ci && npm run check && npm test && npm run build
npm run dev   # http://127.0.0.1:8787/mcp
```

## Деплой
Пуш в `main` → GitHub Actions: проверки, тесты, сборка, деплой функции и шлюза в Yandex Cloud, смоук-тест `tools/list`. Нужны секрет `YC_SA_JSON_CREDENTIALS` и переменные `YC_FOLDER_ID`, `YC_FUNCTION_NAME`, `YC_GATEWAY_NAME`.
