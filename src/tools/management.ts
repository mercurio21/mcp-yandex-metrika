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

const tz = z.string().optional().describe('Часовой пояс статистики (IANA), например Europe/Moscow или Asia/Yekaterinburg. По умолчанию — часовой пояс аккаунта');

export const counterWriteTools = [
  tool({
    name: 'metrika_counter_create',
    title: 'Создать счётчик',
    kind: 'write',
    description: 'Создаёт новый счётчик Метрики для сайта и возвращает его id и HTML-код для вставки на все страницы (поле code). ' +
      'Перед созданием проверь metrika_counters_list с search_string=домен — не дублируй существующий счётчик. ' +
      'Данные начнут собираться только после установки кода на сайт.',
    input: {
      name: z.string().min(1).max(255).describe('Название, например «Лафа — сайт»'),
      site: z.string().min(1).describe('Домен сайта без протокола, например example.ru'),
      mirrors: z.array(z.string().min(1)).max(100).optional().describe('Зеркала и дополнительные домены'),
      time_zone_name: tz,
      webvisor: z.boolean().optional().describe('Включить Вебвизор (запись сессий). По умолчанию включён'),
      clickmap: z.boolean().optional().describe('Карта кликов. По умолчанию включена'),
      track_hash: z.boolean().optional().describe('Отслеживать хеш в адресной строке (для SPA)'),
      ecommerce: z.boolean().optional().describe('Электронная коммерция (dataLayer)'),
      autogoals_enabled: z.boolean().optional().describe('Автоматические цели (клики по телефону, email, формы). По умолчанию включены'),
      visit_threshold: z.number().int().min(1800).max(21600).optional().describe('Таймаут визита, секунды (1800–21600)'),
      extra: z.record(z.string(), z.unknown()).optional().describe('Другие поля объекта counter (как в metrika_counter_get), перекрывают вышеуказанные'),
    },
    run: async (a, m) => {
      const b = (v: boolean | undefined) => (v === undefined ? undefined : Number(v));
      const counter: Record<string, unknown> = {
        name: a.name,
        site2: { site: a.site },
        mirrors2: a.mirrors?.map((site) => ({ site })),
        time_zone_name: a.time_zone_name,
        autogoals_enabled: a.autogoals_enabled,
        visit_threshold: a.visit_threshold,
        code_options: (a.webvisor ?? a.clickmap ?? a.track_hash ?? a.ecommerce) === undefined ? undefined : {
          visor: b(a.webvisor), clickmap: b(a.clickmap), track_hash: b(a.track_hash), ecommerce: b(a.ecommerce),
        },
        ...a.extra,
      };
      const r = await m.request('POST', `${M}/counters`, { json: { counter: dropEmpty(counter) } }) as { counter?: Record<string, unknown> };
      const c = r.counter ?? {};
      return {
        id: c.id, name: c.name, site: (c.site2 as { site?: string } | undefined)?.site ?? c.site, status: c.status,
        code_status: c.code_status, time_zone_name: c.time_zone_name,
        next: 'Вставь code в <head> всех страниц сайта; статус установки — code_status в metrika_counter_get.',
        code: c.code,
      };
    },
  }),
  tool({
    name: 'metrika_counter_delete',
    title: 'Удалить счётчик',
    kind: 'destructive',
    description: 'Удаляет счётчик: сбор данных прекращается, счётчик пропадает из списка. Восстановить можно через metrika_counter_undelete ' +
      '(список удалённых — metrika_counters_list со status=Deleted). Только по явной просьбе владельца.',
    input: { counter_id: counterId },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}`),
  }),
  tool({
    name: 'metrika_counter_undelete',
    title: 'Восстановить счётчик',
    kind: 'write',
    description: 'Восстанавливает удалённый счётчик вместе с накопленными данными.',
    input: { counter_id: counterId },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/undelete`),
  }),
];

export const labelTools = [
  tool({
    name: 'metrika_label_create',
    title: 'Создать метку',
    kind: 'write',
    description: 'Создаёт метку (папку) для группировки счётчиков.',
    input: { name: z.string().min(1).max(255) },
    run: (a, m) => m.request('POST', `${M}/labels`, { json: { label: { name: a.name } } }),
  }),
  tool({
    name: 'metrika_label_update',
    title: 'Переименовать метку',
    kind: 'write',
    description: 'Переименовывает метку.',
    input: { label_id: z.number().int(), name: z.string().min(1).max(255) },
    run: (a, m) => m.request('PUT', `${M}/label/${a.label_id}`, { json: { label: { name: a.name } } }),
  }),
  tool({
    name: 'metrika_label_delete',
    title: 'Удалить метку',
    kind: 'destructive',
    description: 'Удаляет метку. Счётчики не удаляются, только отвязываются.',
    input: { label_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/label/${a.label_id}`),
  }),
  tool({
    name: 'metrika_counter_label',
    title: 'Метка счётчика',
    kind: 'write',
    description: 'Привязывает счётчик к метке (attach=true) или отвязывает (attach=false).',
    input: { counter_id: counterId, label_id: z.number().int(), attach: z.boolean() },
    run: (a, m) => m.request(a.attach ? 'POST' : 'DELETE', `${M}/counter/${a.counter_id}/label/${a.label_id}`),
  }),
];

function dropEmpty(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)));
}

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
    name: 'metrika_filter_update',
    title: 'Изменить фильтр',
    kind: 'write',
    description: 'Меняет фильтр трафика целиком (передай все поля: возьми из metrika_filters_list). status=disabled выключает без удаления.',
    input: {
      counter_id: counterId,
      filter_id: z.number().int(),
      attr: z.enum(['title', 'client_ip', 'url', 'referer', 'uniq_id']),
      type: z.enum(['equal', 'start', 'contain', 'interval', 'me', 'only_mirrors', 'regexp']),
      action: z.enum(['exclude', 'include']),
      value: z.string().optional(),
      start_ip: z.string().optional(),
      end_ip: z.string().optional(),
      status: z.enum(['active', 'disabled']).optional(),
      with_subdomains: z.boolean().optional(),
    },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/filter/${a.filter_id}`, {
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

export const operationTools = [
  tool({
    name: 'metrika_operations_list',
    title: 'Операции над URL',
    kind: 'read',
    description: 'Операции, которые Метрика применяет к URL и рефереру до записи (вырезать якорь/параметры, к нижнему регистру, заменить домен).',
    input: { counter_id: counterId },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/operations`),
  }),
  tool({
    name: 'metrika_operation_create',
    title: 'Создать операцию над URL',
    kind: 'write',
    description: 'Добавляет операцию над URL. Пример: убрать все utm из адресов — action=cut_parameter, attr=url, value=utm_source (по одному параметру) ' +
      'или action=cut_all_parameters. Действует на новые данные.',
    input: {
      counter_id: counterId,
      action: z.enum(['cut_fragment', 'cut_parameter', 'cut_all_parameters', 'merge_https_and_http', 'to_lower', 'replace_domain']),
      attr: z.enum(['url', 'referer']),
      value: z.string().optional().describe('Имя параметра для cut_parameter или новый домен для replace_domain'),
      status: z.enum(['active', 'disabled']).optional(),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/operations`, {
      json: { operation: { action: a.action, attr: a.attr, value: a.value, status: a.status ?? 'active' } },
    }),
  }),
  tool({
    name: 'metrika_operation_update',
    title: 'Изменить операцию над URL',
    kind: 'write',
    description: 'Меняет операцию целиком; status=disabled выключает без удаления.',
    input: {
      counter_id: counterId,
      operation_id: z.number().int(),
      action: z.enum(['cut_fragment', 'cut_parameter', 'cut_all_parameters', 'merge_https_and_http', 'to_lower', 'replace_domain']),
      attr: z.enum(['url', 'referer']),
      value: z.string().optional(),
      status: z.enum(['active', 'disabled']).optional(),
    },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/operation/${a.operation_id}`, {
      json: { operation: { id: a.operation_id, action: a.action, attr: a.attr, value: a.value, status: a.status ?? 'active' } },
    }),
  }),
  tool({
    name: 'metrika_operation_delete',
    title: 'Удалить операцию над URL',
    kind: 'destructive',
    description: 'Удаляет операцию над URL.',
    input: { counter_id: counterId, operation_id: z.number().int() },
    run: (a, m) => m.request('DELETE', `${M}/counter/${a.counter_id}/operation/${a.operation_id}`),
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
    name: 'metrika_grant_update',
    title: 'Изменить доступ',
    kind: 'write',
    description: 'Меняет уровень доступа уже выданного пользователю.',
    input: {
      counter_id: counterId,
      user_login: z.string().min(1),
      perm: z.enum(['view', 'edit', 'analyst']),
      comment: z.string().max(255).optional(),
      partner_data_access: z.boolean().optional().describe('Доступ к отчётам «Монетизация»'),
    },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/grant`, {
      json: { grant: { user_login: a.user_login, perm: a.perm, comment: a.comment, partner_data_access: a.partner_data_access } },
    }),
  }),
  tool({
    name: 'metrika_public_stat',
    title: 'Публичная статистика',
    kind: 'write',
    description: 'Открывает (enable=true) или закрывает (enable=false) статистику счётчика для всех по ссылке. Открывать только по явной просьбе владельца.',
    input: { counter_id: counterId, enable: z.boolean() },
    run: (a, m) => m.request(a.enable ? 'POST' : 'DELETE', `${M}/counter/${a.counter_id}/public_grant`),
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
    name: 'metrika_annotation_update',
    title: 'Изменить примечание',
    kind: 'write',
    description: 'Меняет примечание на графиках (передай все поля).',
    input: {
      counter_id: counterId,
      annotation_id: z.number().int(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      title: z.string().max(255),
      message: z.string().max(1023).optional(),
      time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
      group: z.enum(['A', 'B', 'C', 'D', 'E']).optional(),
    },
    run: (a, m) => m.request('PUT', `${M}/counter/${a.counter_id}/chart_annotation/${a.annotation_id}`, {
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

function csvForm(csv: string, name: string): FormData {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), name);
  return form;
}

export const dataUploadTools = [
  tool({
    name: 'metrika_expenses_upload',
    title: 'Загрузить расходы',
    kind: 'write',
    description: 'Загружает расходы на рекламу (не Директ: VK, Telegram, Авито и т. п.) CSV-текстом для отчётов ROI. ' +
      'Заголовок, например: "Date,UTMSource,UTMMedium,UTMCampaign,Expenses,Currency" (Date — YYYY-MM-DD, Expenses — сумма, Currency — RUB). ' +
      'Сопоставление идёт по UTM-меткам визитов. Статус — metrika_expenses_list.',
    input: {
      counter_id: counterId,
      csv: z.string().min(1).describe('CSV в UTF-8 с заголовком'),
      provider: z.string().max(255).optional().describe('Источник данных, например vk_ads'),
      comment: z.string().max(255).optional(),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/expense/upload`, {
      query: { provider: a.provider, comment: a.comment }, form: csvForm(a.csv, 'expenses.csv'),
    }),
  }),
  tool({
    name: 'metrika_expenses_list',
    title: 'Загрузки расходов',
    kind: 'read',
    description: 'История загрузок расходов и их статусы.',
    input: { counter_id: counterId, limit: z.number().int().min(1).max(1000).optional(), offset: z.number().int().min(0).optional() },
    run: (a, m) => m.request('GET', `${M}/counter/${a.counter_id}/expense/uploadings`, { query: { limit: a.limit, offset: a.offset } }),
  }),
  tool({
    name: 'metrika_expenses_delete',
    title: 'Удалить расходы',
    kind: 'destructive',
    description: 'Удаляет ранее загруженные расходы: CSV с теми же колонками-ключами (Date и UTM-метки), без Expenses.',
    input: {
      counter_id: counterId,
      csv: z.string().min(1),
      provider: z.string().max(255).optional(),
      comment: z.string().max(255).optional(),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/expense/delete`, {
      query: { provider: a.provider, comment: a.comment }, form: csvForm(a.csv, 'expenses_delete.csv'),
    }),
  }),
  tool({
    name: 'metrika_user_params_upload',
    title: 'Загрузить параметры посетителей',
    kind: 'write',
    description: 'Загружает параметры посетителей (из CRM: статус клиента, сегмент) CSV-текстом. Заголовок: "UserId,key,value" или "ClientId,key,value". ' +
      'action=delete_keys удаляет параметры. После загрузки её нужно подтвердить: metrika_user_params_confirm с id из ответа.',
    input: {
      counter_id: counterId,
      csv: z.string().min(1),
      action: z.enum(['update', 'delete_keys']).optional().describe('По умолчанию update'),
    },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/user_params/uploadings/upload`, {
      query: { action: a.action ?? 'update' }, form: csvForm(a.csv, 'params.csv'),
    }),
  }),
  tool({
    name: 'metrika_user_params_confirm',
    title: 'Подтвердить загрузку параметров',
    kind: 'write',
    description: 'Подтверждает загрузку параметров посетителей — без этого Метрика их не применит.',
    input: { counter_id: counterId, uploading_id: z.number().int() },
    run: (a, m) => m.request('POST', `${M}/counter/${a.counter_id}/user_params/uploading/${a.uploading_id}/confirm`),
  }),
];

export const delegateTools = [
  tool({
    name: 'metrika_delegates_list',
    title: 'Представители',
    kind: 'read',
    description: 'Представители — пользователи с полным доступом ко всем счётчикам текущего аккаунта.',
    input: {},
    run: (_a, m) => m.request('GET', `${M}/delegates`),
  }),
  tool({
    name: 'metrika_delegate_add',
    title: 'Добавить представителя',
    kind: 'write',
    description: 'Даёт пользователю полный доступ ко всем счётчикам аккаунта, включая создание и удаление. Только по явной просьбе владельца.',
    input: { user_login: z.string().min(1), comment: z.string().max(255).optional() },
    run: (a, m) => m.request('POST', `${M}/delegates`, { json: { delegate: { user_login: a.user_login, comment: a.comment } } }),
  }),
  tool({
    name: 'metrika_delegate_delete',
    title: 'Удалить представителя',
    kind: 'destructive',
    description: 'Отзывает у представителя доступ ко всем счётчикам аккаунта.',
    input: { user_login: z.string().min(1) },
    run: (a, m) => m.request('DELETE', `${M}/delegate`, { query: { user_login: a.user_login } }),
  }),
];
