import { z } from 'zod';
import { tool } from '../tool.ts';
import { TEXT_LIMIT } from '../metrika.ts';

const counterId = z.number().int().describe('ID счётчика');
const requestId = z.number().int().describe('ID запроса логов (из metrika_logs_create / metrika_logs_list)');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD');
const logQuery = {
  counter_id: counterId,
  date1: day.describe('Первый день, YYYY-MM-DD'),
  date2: day.describe('Последний день, YYYY-MM-DD; не может быть сегодняшним'),
  source: z.enum(['visits', 'hits']).describe('visits — визиты (поля ym:s:…), hits — просмотры и события (поля ym:pv:…)'),
  fields: z.array(z.string()).min(1).describe('Поля, например ym:s:visitID, ym:s:date, ym:s:clientID, ym:s:lastTrafficSource, ym:s:goalsID'),
  attribution: z.enum(['FIRST', 'LAST', 'LASTSIGN', 'LAST_YANDEX_DIRECT_CLICK', 'CROSS_DEVICE_LAST_SIGNIFICANT', 'CROSS_DEVICE_FIRST',
    'CROSS_DEVICE_LAST_YANDEX_DIRECT_CLICK', 'CROSS_DEVICE_LAST', 'AUTOMATIC']).optional().describe('Модель атрибуции, по умолчанию LASTSIGN'),
};
const q = (a: { date1: string; date2: string; source: string; fields: string[]; attribution?: string }) =>
  ({ date1: a.date1, date2: a.date2, source: a.source, fields: a.fields, attribution: a.attribution });

export const logTools = [
  tool({
    name: 'metrika_logs_evaluate',
    title: 'Logs API: проверить запрос',
    kind: 'read',
    description: 'Проверяет, можно ли создать запрос сырых логов с такими параметрами (хватит ли квоты, нет ли ошибки в полях). Вызывай перед metrika_logs_create.',
    input: logQuery,
    run: (a, m) => m.request('GET', `/management/v1/counter/${a.counter_id}/logrequests/evaluate`, { query: q(a) }),
  }),
  tool({
    name: 'metrika_logs_create',
    title: 'Logs API: заказать логи',
    kind: 'write',
    description: 'Создаёт запрос сырых данных (визиты или хиты) за период. Подготовка занимает от минут до часов: ' +
      'проверяй статус через metrika_logs_get, пока status не станет processed, затем скачивай части через metrika_logs_download. ' +
      'После скачивания очисти запрос (metrika_logs_clean) — подготовленные логи занимают квоту счётчика.',
    input: logQuery,
    run: (a, m) => m.request('POST', `/management/v1/counter/${a.counter_id}/logrequests`, { query: q(a) }),
  }),
  tool({
    name: 'metrika_logs_list',
    title: 'Logs API: запросы',
    kind: 'read',
    description: 'Все запросы логов счётчика со статусами и числом частей.',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `/management/v1/counter/${a.counter_id}/logrequests`),
  }),
  tool({
    name: 'metrika_logs_get',
    title: 'Logs API: статус запроса',
    kind: 'read',
    description: 'Статус запроса логов (created, processed, canceled, cleaned_by_user, processing_failed …) и список частей (parts) для скачивания.',
    input: { counter_id: counterId, request_id: requestId },
    run: (a, m) => m.request('GET', `/management/v1/counter/${a.counter_id}/logrequest/${a.request_id}`),
  }),
  tool({
    name: 'metrika_logs_download',
    title: 'Logs API: скачать часть',
    kind: 'read',
    description: 'Скачивает одну часть подготовленных логов (TSV, первая строка — заголовок). Номера частей — в parts из metrika_logs_get. ' +
      `Возвращает первые ${TEXT_LIMIT} символов и общее число строк; для больших выгрузок дроби период.`,
    input: {
      counter_id: counterId, request_id: requestId,
      part: z.number().int().min(0).describe('Номер части, с 0'),
      max_chars: z.number().int().min(1000).max(TEXT_LIMIT).optional().describe(`Сколько символов вернуть, по умолчанию ${TEXT_LIMIT}`),
    },
    run: async (a, m) => {
      const tsv = await m.request('GET', `/management/v1/counter/${a.counter_id}/logrequest/${a.request_id}/part/${a.part}/download`, { text: true }) as string;
      const lines = tsv.split('\n').filter(Boolean).length;
      const limit = a.max_chars ?? TEXT_LIMIT;
      if (tsv.length <= limit) return tsv;
      const cut = tsv.slice(0, limit);
      const shown = cut.slice(0, cut.lastIndexOf('\n') + 1);
      return `${shown}\n[обрезано: показано ${shown.split('\n').filter(Boolean).length} из ${lines} строк (с заголовком), всего ${tsv.length} символов. Сократи период или число полей.]`;
    },
  }),
  tool({
    name: 'metrika_logs_cancel',
    title: 'Logs API: отменить',
    kind: 'write',
    description: 'Отменяет запрос логов, который ещё не подготовлен.',
    input: { counter_id: counterId, request_id: requestId },
    run: (a, m) => m.request('POST', `/management/v1/counter/${a.counter_id}/logrequest/${a.request_id}/cancel`),
  }),
  tool({
    name: 'metrika_logs_clean',
    title: 'Logs API: очистить',
    kind: 'destructive',
    description: 'Удаляет подготовленные логи запроса и освобождает квоту счётчика. Скачать их после этого нельзя.',
    input: { counter_id: counterId, request_id: requestId },
    run: (a, m) => m.request('POST', `/management/v1/counter/${a.counter_id}/logrequest/${a.request_id}/clean`),
  }),
];
