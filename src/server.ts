import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { MetrikaClient } from './metrika.ts';
import { register } from './tool.ts';
import { reportTools } from './tools/reports.ts';
import { logTools } from './tools/logs.ts';
import {
  annotationTools, counterTools, counterWriteTools, dataUploadTools, delegateTools, filterTools, goalTools, grantTools,
  labelTools, offlineTools, operationTools, segmentTools,
} from './tools/management.ts';

export const ALL_TOOLS = [
  ...counterTools, ...counterWriteTools, ...labelTools, ...reportTools, ...goalTools, ...segmentTools, ...filterTools,
  ...operationTools, ...logTools, ...annotationTools, ...offlineTools, ...dataUploadTools, ...grantTools, ...delegateTools,
];

const INSTRUCTIONS = 'Яндекс Метрика: счётчики, отчёты (трафик, источники, страницы, конверсии целей), сырые логи (Logs API), цели, сегменты, фильтры, примечания, офлайн-конверсии, доступы. ' +
  'Начинай с metrika_counters_list, чтобы узнать id счётчика. Для вопросов о цифрах — metrika_report (таблица) или metrika_report_bytime (динамика). ' +
  'Изменения (цели, фильтры, доступы, загрузки) выполняй только по просьбе пользователя. При ошибке читай её текст: там написано, можно ли повторить и через сколько.';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** BYOK: the router sends the user's Yandex ID OAuth token as X-Yandex-Oauth-Token (as mcp-yandex-webmaster);
 *  `Authorization: OAuth|Bearer <token>` is accepted for direct use. */
export function tokenFrom(req: Request): string | undefined {
  const byok = req.headers.get('x-yandex-oauth-token')?.trim();
  if (byok) return byok.replace(/^(?:OAuth|Bearer)\s+/i, '');
  const h = req.headers.get('authorization')?.trim();
  if (!h) return undefined;
  const m = /^(?:OAuth|Bearer)\s+(.+)$/i.exec(h);
  const t = (m ? m[1] : h).trim();
  return t || undefined;
}

/** One stateless MCP exchange. */
export async function handleMcp(req: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'POST') {
    return json(405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: stateless server, POST only' }, id: null });
  }
  const token = tokenFrom(req);
  if (!token) {
    return json(401, {
      jsonrpc: '2.0', id: null,
      error: { code: -32001, message: 'Нет токена Яндекс Метрики: нужен заголовок X-Yandex-Oauth-Token (OAuth-токен Яндекс ID с правом metrika:read/metrika:write, BYOK в роутере).' },
    });
  }
  const server = new McpServer({ name: 'yandex-metrika', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  register(server, new MetrikaClient(token, fetchImpl), ALL_TOOLS);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
