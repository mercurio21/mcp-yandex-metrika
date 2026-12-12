import { z } from 'zod';
import { tool } from '../tool.ts';

const ids = z.array(z.number().int()).min(1).describe('ID счётчиков (из metrika_counters_list)');
const metrics = z.array(z.string()).min(1).max(20)
  .describe('Метрики, до 20, например ym:s:visits, ym:s:users, ym:s:pageviews, ym:s:bounceRate, ym:s:avgVisitDurationSeconds, ym:s:goal<ID>reaches');
const dimensions = z.array(z.string()).max(10).optional()
  .describe('Группировки, до 10, например ym:s:date, ym:s:lastTrafficSource, ym:s:lastSearchEngine, ym:s:UTMSource, ym:s:regionCity, ym:s:deviceCategory, ym:s:startURL');
const date = z.string().describe('YYYY-MM-DD или today, yesterday, NdaysAgo (например 30daysAgo)');
const filters = z.string().optional()
  .describe("Фильтр сегментации, например ym:s:trafficSource=='organic' AND ym:s:regionCity=='Москва'");
const accuracy = z.string().optional()
  .describe('Семплирование: low, medium, high, full или доля 0.1. Для больших периодов уменьшай, если отчёт падает по таймауту');
const common = {
  ids, metrics, dimensions,
  filters,
  preset: z.string().optional().describe('Шаблон отчёта вместо metrics/dimensions, например sources_summary, traffic, sources_search_phrases'),
  accuracy,
  timezone: z.string().optional().describe('Часовой пояс ±hh:mm; по умолчанию часовой пояс счётчика'),
  direct_client_logins: z.array(z.string()).optional().describe('Логины клиентов Директа для отчётов о расходах'),
  include_undefined: z.boolean().optional().describe('Включать строки с неопределёнными значениями первой группировки'),
};
const page = {
  sort: z.array(z.string()).optional().describe('Сортировка; минус — по убыванию, например -ym:s:visits'),
  limit: z.number().int().min(1).max(100_000).optional().describe('Строк на странице, по умолчанию 100'),
  offset: z.number().int().min(1).optional().describe('Номер первой строки, с 1'),
};

const base = (a: {
  ids: number[]; metrics: string[]; dimensions?: string[]; filters?: string; preset?: string; accuracy?: string;
  timezone?: string; direct_client_logins?: string[]; include_undefined?: boolean;
}) => ({
  ids: a.ids, metrics: a.metrics, dimensions: a.dimensions, filters: a.filters, preset: a.preset, accuracy: a.accuracy,
  timezone: a.timezone, direct_client_logins: a.direct_client_logins, include_undefined: a.include_undefined, lang: 'ru',
});

export const reportTools = [
  tool({
    name: 'metrika_report',
    title: 'Отчёт: таблица',
    kind: 'read',
    description: 'Отчёт Метрики в виде таблицы (API отчётов /stat/v1/data): метрики в разрезе группировок за период. ' +
      'Основной инструмент для вопросов «сколько визитов, откуда трафик, какие страницы, конверсии целей». ' +
      'Лимит: 200 запросов за 5 минут на пользователя, не больше 3 параллельно.',
    input: { ...common, date1: date.optional().describe('Начало периода, по умолчанию 6daysAgo'), date2: date.optional().describe('Конец периода, по умолчанию today'), ...page },
    run: (a, m) => m.request('GET', '/stat/v1/data', {
      query: { ...base(a), date1: a.date1, date2: a.date2, sort: a.sort, limit: a.limit, offset: a.offset },
    }),
  }),
  tool({
    name: 'metrika_report_bytime',
    title: 'Отчёт: динамика',
    kind: 'read',
    description: 'Отчёт с разбивкой по времени (/stat/v1/data/bytime) — для графиков и динамики: метрики по дням/неделям/месяцам. ' +
      'С группировками возвращает до 30 строк (top_keys).',
    input: {
      ...common,
      date1: date.optional(), date2: date.optional(),
      group: z.enum(['all', 'auto', 'minute', 'dekaminute', 'hour', 'day', 'week', 'month', 'quarter', 'year']).optional().describe('Шаг времени, по умолчанию week'),
      top_keys: z.number().int().min(1).max(30).optional().describe('Сколько строк группировок, до 30'),
    },
    run: (a, m) => m.request('GET', '/stat/v1/data/bytime', {
      query: { ...base(a), date1: a.date1, date2: a.date2, group: a.group, top_keys: a.top_keys },
    }),
  }),
  tool({
    name: 'metrika_report_comparison',
    title: 'Отчёт: сравнение сегментов',
    kind: 'read',
    description: 'Сравнение двух сегментов или двух периодов (/stat/v1/data/comparison): A и B со своими датами и фильтрами, например «этот месяц против прошлого».',
    input: {
      ...common,
      date1_a: date.optional(), date2_a: date.optional(), date1_b: date.optional(), date2_b: date.optional(),
      filters_a: z.string().optional().describe('Фильтр сегмента A'),
      filters_b: z.string().optional().describe('Фильтр сегмента B'),
      ...page,
    },
    run: (a, m) => m.request('GET', '/stat/v1/data/comparison', {
      query: {
        ...base(a), date1_a: a.date1_a, date2_a: a.date2_a, date1_b: a.date1_b, date2_b: a.date2_b,
        filters_a: a.filters_a, filters_b: a.filters_b, sort: a.sort, limit: a.limit, offset: a.offset,
      },
    }),
  }),
  tool({
    name: 'metrika_report_drilldown',
    title: 'Отчёт: дерево',
    kind: 'read',
    description: 'Отчёт-дерево (/stat/v1/data/drilldown): раскрывает группировки по одному уровню. ' +
      'Без parent_id — верхний уровень; чтобы раскрыть строку, передай parent_id — список ключей пути (id из предыдущего ответа).',
    input: {
      ...common, date1: date.optional(), date2: date.optional(),
      parent_id: z.array(z.string()).optional().describe('Путь к раскрываемой строке, например ["organic"]'),
      ...page,
    },
    run: (a, m) => m.request('GET', '/stat/v1/data/drilldown', {
      query: {
        ...base(a), date1: a.date1, date2: a.date2,
        parent_id: a.parent_id ? JSON.stringify(a.parent_id) : undefined, sort: a.sort, limit: a.limit, offset: a.offset,
      },
    }),
  }),
];
