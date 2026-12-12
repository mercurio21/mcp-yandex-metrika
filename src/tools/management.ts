import { z } from 'zod';
import { tool } from '../tool.ts';

const counterId = z.number().int().describe('ID счётчика (из metrika_counters_list)');
const M = '/management/v1';

export const counterTools = [
  tool({
    name: 'metrika_counters_list',
    title: 'Счётчики',
    kind: 'read',
    description: 'Счётчики, доступные токену: id, название, сайт, статус, уровень доступа (own/view/edit). С этого начинай — id нужен остальным инструментам.',
    input: {
      search_string: z.string().optional().describe('Подстрока названия или сайта, либо полный id'),
      permission: z.array(z.enum(['own', 'view', 'edit'])).optional(),
      status: z.enum(['Active', 'Deleted']).optional().describe('По умолчанию Active'),
      favorite: z.boolean().optional(),
      per_page: z.number().int().min(1).max(10_000).optional().describe('По умолчанию 100'),
      offset: z.number().int().min(1).optional(),
    },
    run: async (a, m) => {
      const r = await m.request('GET', `${M}/counters`, {
        query: {
          search_string: a.search_string, permission: a.permission, status: a.status, favorite: a.favorite,
          per_page: a.per_page ?? 100, offset: a.offset,
        },
      }) as { rows?: number; counters?: Array<Record<string, unknown>> };
      return {
        rows: r.rows,
        counters: (r.counters ?? []).map((c) => ({
          id: c.id, name: c.name, site: c.site, status: c.status, permission: c.permission,
          owner_login: c.owner_login, code_status: c.code_status, favorite: c.favorite, create_time: c.create_time,
        })),
      };
    },
  }),
  tool({
    name: 'metrika_counter_get',
    title: 'Счётчик',
    kind: 'read',
    description: 'Полные настройки счётчика. Через fields можно сразу получить цели, фильтры, доступы, зеркала, операции.',
    input: {
      counter_id: counterId,
      fields: z.array(z.enum(['goals', 'mirrors', 'grants', 'filters', 'operations', 'counter_flags', 'measurement_tokens'])).optional(),
    },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}`, { query: { field: a.fields } }),
  }),
  tool({
    name: 'metrika_counter_update',
    title: 'Изменить счётчик',
    kind: 'write',
    description: 'Меняет настройки счётчика: передай только изменяемые поля объекта counter (например name, site2, mirrors2, time_zone_name, favorite). ' +
      'Структура — как в ответе metrika_counter_get.',
    input: { counter_id: counterId, counter: z.record(z.string(), z.unknown()).describe('Изменяемые поля счётчика') },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}`, { json: { counter: a.counter } }),
  }),
  tool({
    name: 'metrika_labels_list',
    title: 'Метки счётчиков',
    kind: 'read',
    description: 'Метки (папки), которыми пользователь группирует счётчики.',
    input: {},
    run: (_a, m) => m.request('GET', `${M}/labels`),
  }),
];

const goal = z.record(z.string(), z.unknown()).describe(
  'Объект цели. Обязательны name и type. Примеры: ' +
  '{"name":"Заявка","type":"url","conditions":[{"type":"contain","url":"/thanks"}]}; ' +
  '{"name":"Клик по кнопке","type":"action","conditions":[{"type":"exact","url":"button_click"}]} (JavaScript-событие ym(…,"reachGoal","button_click")); ' +
  '{"name":"3 страницы","type":"number","depth":3}. Условия url: exact, contain, start, regexp, action.',
);

export const goalTools = [
  tool({
    name: 'metrika_goals_list',
    title: 'Цели',
    kind: 'read',
    description: 'Цели счётчика: id, название, тип, условия. id цели нужен для метрик вида ym:s:goal<ID>reaches и ym:s:goal<ID>conversionRate.',
    input: { counter_id: counterId, use_deleted: z.boolean().optional().describe('Включить удалённые') },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/goals`, { query: { useDeleted: a.use_deleted } }),
  }),
  tool({
    name: 'metrika_goal_create',
    title: 'Создать цель',
    kind: 'write',
    description: 'Создаёт цель на счётчике. Данные по ней собираются с момента создания, задним числом не считаются.',
    input: { counter_id: counterId, goal },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/goals`, { json: { goal: a.goal } }),
  }),
  tool({
    name: 'metrika_goal_update',
    title: 'Изменить цель',
    kind: 'write',
    description: 'Заменяет цель целиком: передай полный объект (возьми из metrika_goals_list и измени нужное).',
    input: { counter_id: counterId, goal_id: z.number().int(), goal },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/goal/${a.goal_id}`, { json: { goal: a.goal } }),
  }),
  tool({
    name: 'metrika_goal_delete',
    title: 'Удалить цель',
    kind: 'destructive',
    description: 'Удаляет цель. Отчёты по ней перестанут считаться.',
    input: { counter_id: counterId, goal_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/goal/${a.goal_id}`),
  }),
];

export const filterTools = [
  tool({
    name: 'metrika_filters_list',
    title: 'Фильтры',
    kind: 'read',
    description: 'Фильтры трафика счётчика (исключить/оставить по URL, IP, рефереру, заголовку).',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/filters`),
  }),
  tool({
    name: 'metrika_filter_create',
    title: 'Создать фильтр',
    kind: 'write',
    description: 'Добавляет фильтр трафика. Действует на новые данные, прошлые не меняет. Пример: исключить свой IP — attr=client_ip, type=equal, action=exclude, value=1.2.3.4.',
    input: {
      counter_id: counterId,
      attr: z.enum(['title', 'client_ip', 'url', 'referer', 'uniq_id']),
      type: z.enum(['equal', 'start', 'contain', 'interval', 'me', 'only_mirrors', 'regexp']),
      action: z.enum(['exclude', 'include']),
      value: z.string().optional(),
      start_ip: z.string().optional().describe('Для type=interval'),
      end_ip: z.string().optional().describe('Для type=interval'),
      status: z.enum(['active', 'disabled']).optional(),
      with_subdomains: z.boolean().optional(),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/filters`, {
      json: {
        filter: {
          attr: a.attr, type: a.type, action: a.action, value: a.value, start_ip: a.start_ip, end_ip: a.end_ip,
          status: a.status ?? 'active', with_subdomains: a.with_subdomains === undefined ? undefined : Number(a.with_subdomains),
        },
      },
    }),
  }),
  tool({
    name: 'metrika_filter_delete',
    title: 'Удалить фильтр',
    kind: 'destructive',
    description: 'Удаляет фильтр трафика.',
    input: { counter_id: counterId, filter_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/filter/${a.filter_id}`),
  }),
];

export const segmentTools = [
  tool({
    name: 'metrika_segments_list',
    title: 'Сегменты',
    kind: 'read',
    description: 'Сохранённые сегменты счётчика. expression сегмента можно передать в filters отчёта.',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/apisegment/segments`),
  }),
  tool({
    name: 'metrika_segment_create',
    title: 'Создать сегмент',
    kind: 'write',
    description: "Сохраняет сегмент. expression — в синтаксисе filters, например ym:s:trafficSource=='organic'.",
    input: { counter_id: counterId, name: z.string().min(1).max(255), expression: z.string().min(1) },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/apisegment/segments`, {
      json: { segment: { name: a.name, expression: a.expression } },
    }),
  }),
  tool({
    name: 'metrika_segment_update',
    title: 'Изменить сегмент',
    kind: 'write',
    description: 'Меняет название или выражение сегмента.',
    input: { counter_id: counterId, segment_id: z.number().int(), name: z.string().min(1).max(255), expression: z.string().min(1) },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/apisegment/segment/${a.segment_id}`, {
      json: { segment: { name: a.name, expression: a.expression } },
    }),
  }),
  tool({
    name: 'metrika_segment_delete',
    title: 'Удалить сегмент',
    kind: 'destructive',
    description: 'Удаляет сохранённый сегмент.',
    input: { counter_id: counterId, segment_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/apisegment/segment/${a.segment_id}`),
  }),
];

export const grantTools = [
  tool({
    name: 'metrika_grants_list',
    title: 'Доступы',
    kind: 'read',
    description: 'Кому выдан доступ к счётчику и с каким уровнем.',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/grants`),
  }),
  tool({
    name: 'metrika_grant_add',
    title: 'Выдать доступ',
    kind: 'write',
    description: 'Выдаёт пользователю Яндекса доступ к счётчику. Только по явной просьбе владельца. Лимит Метрики: 3 выдачи в час на счётчик.',
    input: {
      counter_id: counterId,
      user_login: z.string().min(1).describe('Логин Яндекса'),
      perm: z.enum(['view', 'edit', 'analyst', 'public_stat']).describe('view — просмотр, edit — полный доступ, analyst — аналитик'),
      comment: z.string().max(255).optional(),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/grants`, {
      json: { grant: { user_login: a.user_login, perm: a.perm, comment: a.comment } },
    }),
  }),
  tool({
    name: 'metrika_grant_revoke',
    title: 'Отозвать доступ',
    kind: 'destructive',
    description: 'Отзывает доступ пользователя к счётчику.',
    input: { counter_id: counterId, user_login: z.string().min(1) },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/grant`, { query: { user_login: a.user_login } }),
  }),
];

export const annotationTools = [
  tool({
    name: 'metrika_annotations_list',
    title: 'Примечания на графиках',
    kind: 'read',
    description: 'Примечания на графиках счётчика (запуски кампаний, релизы, сбои).',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/chart_annotations`),
  }),
  tool({
    name: 'metrika_annotation_create',
    title: 'Добавить примечание',
    kind: 'write',
    description: 'Ставит примечание на графики счётчика на дату.',
    input: {
      counter_id: counterId,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD'),
      title: z.string().max(255),
      message: z.string().max(1023).optional(),
      time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().describe('hh:mm:ss'),
      group: z.enum(['A', 'B', 'C', 'D', 'E']).optional().describe('Группа примечаний, по умолчанию A'),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/chart_annotations`, {
      json: { chart_annotation: { date: a.date, title: a.title, message: a.message, time: a.time, group: a.group ?? 'A' } },
    }),
  }),
  tool({
    name: 'metrika_annotation_delete',
    title: 'Удалить примечание',
    kind: 'destructive',
    description: 'Удаляет примечание с графиков.',
    input: { counter_id: counterId, annotation_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/chart_annotation/${a.annotation_id}`),
  }),
];

export const offlineTools = [
  tool({
    name: 'metrika_offline_conversions_upload',
    title: 'Загрузить офлайн-конверсии',
    kind: 'write',
    description: 'Загружает офлайн-конверсии (продажи из CRM, звонки) CSV-текстом. Первая строка — заголовок, например ' +
      '"ClientId,Target,DateTime,Price,Currency" (ClientId из куки _ym_uid, либо UserId/Yclid/EmailMd5/PhoneMd5; Target — идентификатор JavaScript-цели; ' +
      'DateTime — unix timestamp). Цель должна существовать. Статус обработки — metrika_offline_conversions_list.',
    input: {
      counter_id: counterId,
      csv: z.string().min(1).describe('Содержимое CSV в UTF-8'),
      type: z.enum(['BASIC', 'CALLS', 'CHATS']).optional().describe('По умолчанию BASIC'),
      comment: z.string().max(255).optional(),
    },
    run: (a, m) => {
      const form = new FormData();
      form.append('file', new Blob([a.csv], { type: 'text/csv' }), 'conversions.csv');
      return m.request('POST', `${M}/counter/${a.counter_id}/offline_conversions/upload`, {
        query: { type: a.type, comment: a.comment }, form,
      });
    },
  }),
  tool({
    name: 'metrika_offline_conversions_list',
    title: 'Загрузки офлайн-конверсий',
    kind: 'read',
    description: 'История загрузок офлайн-конверсий и их статусы (обработано, ошибки строк).',
    input: {
      counter_id: counterId,
      type: z.enum(['BASIC', 'CALLS', 'CHATS']).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      offset: z.number().int().min(0).optional(),
    },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/offline_conversions/uploadings`, {
      query: { type: a.type, limit: a.limit, offset: a.offset },
    }),
  }),
];
