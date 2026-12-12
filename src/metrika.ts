// Yandex Metrika REST client. The OAuth token arrives with every request from the router (BYOK);
// nothing is stored. Error texts are written for the agent: it never sees HTTP headers.
export const METRIKA_BASE = 'https://api-metrika.yandex.net';
const TIMEOUT_MS = 25_000;
const BODY_SNIPPET = 1500;
export const TEXT_LIMIT = 60_000;

export class MetrikaError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type QueryValue = string | number | boolean | Array<string | number> | undefined;

export type RequestOptions = {
  query?: Record<string, QueryValue>;
  json?: unknown;
  form?: FormData;
  /** Return the body as text (Logs API parts are TSV). */
  text?: boolean;
};

export class MetrikaClient {
  #token: string;
  #fetch: typeof fetch;
  #base: string;

  constructor(token: string, fetchImpl: typeof fetch = fetch, base = METRIKA_BASE) {
    this.#token = token;
    this.#fetch = fetchImpl;
    this.#base = base;
  }

  async request(method: string, path: string, opts: RequestOptions = {}): Promise<unknown> {
    const label = `${method} ${path}`;
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v === undefined || v === '') continue;
      url.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v));
    }
    const headers: Record<string, string> = { authorization: `OAuth ${this.#token}` };
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.json); }
    const write = method !== 'GET';
    let res: Response;
    try {
      res = await this.#fetch(url.toString(), { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const timeout = err instanceof Error && err.name === 'TimeoutError';
      throw new MetrikaError(
        `${label}: ${timeout ? `Метрика не ответила за ${TIMEOUT_MS / 1000} с` : `сетевая ошибка (${String(err)})`}. ` +
        (write
          ? 'Изменение могло дойти до Метрики: перед повтором прочитай объект заново.'
          : 'Можно повторить через 10–30 секунд; для тяжёлого отчёта сократи период, число группировок или включи семплирование (accuracy).'),
        504,
      );
    }
    const text = await res.text();
    if (!res.ok) throw new MetrikaError(describeFailure(res.status, text, label, write), res.status);
    if (opts.text) return text;
    if (!text) return { ok: true };
    try { return JSON.parse(text); } catch { return { raw: text.slice(0, BODY_SNIPPET) }; }
  }
}

type MetrikaErrorBody = { code?: number; message?: string; errors?: Array<{ error_type?: string; message?: string; location?: string }> };

const QUOTA_ADVICE: Record<string, string> = {
  quota_requests_by_uid: 'Исчерпан суточный лимит запросов пользователя (5000 в сутки). Сбрасывается в 00:00 GMT (03:00 МСК). До этого не повторяй.',
  quota_requests_by_ip: 'Слишком много запросов в секунду. Повтори через 2–5 с.',
  quota_parallel_requests: 'Больше 3 одновременных запросов от пользователя. Делай запросы последовательно и повтори через 5–10 с.',
  quota_requests_by_counter_id: 'Исчерпан лимит запросов к отчётам по счётчику (200 за 5 минут). Повтори через 5 минут.',
  quota_delegate_requests: 'Лимит добавления представителей (3 в час). Повтори в начале следующего часа.',
  quota_grants_requests: 'Лимит выдачи доступов к счётчику (3 в час). Повтори в начале следующего часа.',
};

export function describeFailure(status: number, body: string, label: string, write: boolean): string {
  let parsed: MetrikaErrorBody = {};
  try { parsed = JSON.parse(body); } catch { /* not JSON */ }
  const types = (parsed.errors ?? []).map((e) => e.error_type).filter(Boolean) as string[];
  const details = (parsed.errors ?? []).map((e) => [e.error_type, e.message, e.location].filter(Boolean).join(': ')).join('; ');
  const snippet = (details || parsed.message || body).replace(/\s+/g, ' ').trim().slice(0, BODY_SNIPPET);
  const metrika = snippet ? ` Ответ Метрики: ${snippet}` : '';
  if (status === 429) {
    const advice = types.map((t) => QUOTA_ADVICE[t]).find(Boolean) ??
      'Повтори через 60 с; если снова 429, увеличивай паузу вдвое. Отчёты: не больше 200 запросов за 5 минут, 3 параллельных.';
    return `${label}: Метрика ограничила частоту запросов (HTTP 429), запрос НЕ выполнен. ${advice} Не повторяй в цикле без паузы.${metrika}`;
  }
  if (status === 401 || types.includes('invalid_token') || types.includes('unauthorized')) {
    return `${label}: Метрика не приняла токен (HTTP ${status}), запрос НЕ выполнен. Повтор не поможет: токен отозван или истёк.` +
      ' Пусть пользователь переподключит Яндекс Метрику в роутере (получит новый OAuth-токен).' + metrika;
  }
  if (status === 403) {
    return `${label}: нет доступа (HTTP 403). У токена нет нужного права (чтение — metrika:read, изменения — metrika:write)` +
      ' или у пользователя нет доступа к этому счётчику (проверь id через metrika_counters_list). Повтор не поможет.' + metrika;
  }
  if (status === 404) return `${label}: не найдено (HTTP 404). Проверь id счётчика и объекта.${metrika}`;
  if (status === 409) return `${label}: конфликт (HTTP 409): такой объект уже есть или состояние изменилось. Прочитай текущее состояние.${metrika}`;
  if (status === 400) {
    return `${label}: Метрика отклонила параметры (HTTP 400), запрос НЕ выполнен. Исправь их по тексту ошибки; повтор без изменений не поможет.` +
      (types.some((t) => t === 'query_error' || t === 'too_much_rows' || t === 'filter_limits')
        ? ' Запрос слишком тяжёлый: сократи период, число группировок и фильтров или включи семплирование (accuracy).'
        : '') + metrika;
  }
  if (status >= 400 && status < 500) return `${label}: Метрика отклонила запрос (HTTP ${status}). Повтор без изменений не поможет.${metrika}`;
  return `${label}: ошибка на стороне Метрики (HTTP ${status}).` +
    (write ? ' Изменение могло примениться: перед повтором проверь текущее состояние.' : ' Повтори через 30–60 секунд.') + metrika;
}
