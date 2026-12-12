import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp, ALL_TOOLS, tokenFrom } from '../src/server.ts';
import { handler } from '../src/handler.ts';

type Call = { method: string; url: URL; auth: string | null; body?: unknown };

function fakeMetrika(routes: Record<string, (c: Call) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get('authorization');
    const c: Call = { method: init?.method ?? 'GET', url, auth, body: init?.body };
    calls.push(c);
    const h = routes[`${c.method} ${url.pathname}`];
    return h ? h(c) : new Response('{"code":404,"message":"not found"}', { status: 404 });
  };
  return { impl, calls };
}

function rpc(method: string, params: unknown, auth: string | null = 'OAuth tok'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (auth) headers.authorization = auth;
  return new Request('http://x/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
}
const call = (name: string, args: unknown, auth?: string) => rpc('tools/call', { name, arguments: args }, auth);

test('tools/list exposes every tool with annotations and unique names', async () => {
  const body = await (await handleMcp(rpc('tools/list', {}))).json();
  const tools = body.result.tools as Array<{ name: string; annotations: { readOnlyHint: boolean } }>;
  assert.equal(tools.length, ALL_TOOLS.length);
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  assert.ok(tools.every((t) => t.name.startsWith('metrika_')));
  assert.equal(tools.find((t) => t.name === 'metrika_report')!.annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'metrika_goal_delete')!.annotations.readOnlyHint, false);
});

test('missing token → 401 JSON-RPC error', async () => {
  const res = await handleMcp(rpc('tools/list', {}, null));
  assert.equal(res.status, 401);
  assert.match((await res.json()).error.message, /X-Yandex-Oauth-Token/);
});

test('token accepted as OAuth, Bearer or bare', () => {
  const r = (h: string) => new Request('http://x', { headers: { authorization: h } });
  assert.equal(tokenFrom(r('OAuth y0_abc')), 'y0_abc');
  assert.equal(tokenFrom(r('Bearer y0_abc')), 'y0_abc');
  assert.equal(tokenFrom(r('y0_abc')), 'y0_abc');
  const byok = new Request('http://x', { headers: { 'x-yandex-oauth-token': 'y0_byok', authorization: 'Bearer router-iam' } });
  assert.equal(tokenFrom(byok), 'y0_byok');
});

test('report joins arrays, forwards the token as OAuth, drops empty params', async () => {
  const f = fakeMetrika({ 'GET /stat/v1/data': () => Response.json({ data: [], totals: [10] }) });
  const body = await (await handleMcp(call('metrika_report', {
    ids: [1, 2], metrics: ['ym:s:visits', 'ym:s:users'], dimensions: ['ym:s:date'], date1: '30daysAgo', sort: ['-ym:s:visits'],
  }, 'Bearer secret'), f.impl)).json();
  assert.equal(body.result.isError, undefined);
  const c = f.calls[0];
  assert.equal(c.auth, 'OAuth secret');
  assert.equal(c.url.searchParams.get('ids'), '1,2');
  assert.equal(c.url.searchParams.get('metrics'), 'ym:s:visits,ym:s:users');
  assert.equal(c.url.searchParams.get('sort'), '-ym:s:visits');
  assert.equal(c.url.searchParams.has('date2'), false);
  assert.equal(c.url.searchParams.has('filters'), false);
});

test('drilldown sends parent_id as a JSON list', async () => {
  const f = fakeMetrika({ 'GET /stat/v1/data/drilldown': () => Response.json({ data: [] }) });
  await handleMcp(call('metrika_report_drilldown', { ids: [1], metrics: ['ym:s:visits'], parent_id: ['organic'] }), f.impl);
  assert.equal(f.calls[0].url.searchParams.get('parent_id'), '["organic"]');
});

test('counters list is trimmed to useful fields', async () => {
  const f = fakeMetrika({
    'GET /management/v1/counters': () => Response.json({ rows: 1, counters: [{ id: 5, name: 'site', site: 'a.ru', code_options: { huge: true } }] }),
  });
  const body = await (await handleMcp(call('metrika_counters_list', {}), f.impl)).json();
  const out = JSON.parse(body.result.content[0].text);
  assert.deepEqual(out.counters[0].id, 5);
  assert.equal('code_options' in out.counters[0], false);
  assert.equal(f.calls[0].url.searchParams.get('per_page'), '100');
});

test('goal create wraps the body', async () => {
  const f = fakeMetrika({ 'POST /management/v1/counter/7/goals': () => Response.json({ goal: { id: 99 } }) });
  await handleMcp(call('metrika_goal_create', { counter_id: 7, goal: { name: 'Заявка', type: 'url', conditions: [{ type: 'contain', url: '/thanks' }] } }), f.impl);
  assert.deepEqual(JSON.parse(String(f.calls[0].body)).goal.name, 'Заявка');
});

test('logs download truncates long TSV and reports line counts', async () => {
  const tsv = 'ym:s:visitID\tym:s:date\n' + Array.from({ length: 5000 }, (_, i) => `${i}\t2026-12-01`).join('\n') + '\n';
  const f = fakeMetrika({ 'GET /management/v1/counter/1/logrequest/2/part/0/download': () => new Response(tsv) });
  const body = await (await handleMcp(call('metrika_logs_download', { counter_id: 1, request_id: 2, part: 0, max_chars: 1000 }), f.impl)).json();
  const text = body.result.content[0].text as string;
  assert.match(text, /обрезано/);
  assert.match(text, /из 5001 строк/);
  assert.ok(text.startsWith('ym:s:visitID'));
});

test('offline conversions upload is multipart with the CSV file', async () => {
  const f = fakeMetrika({ 'POST /management/v1/counter/3/offline_conversions/upload': () => Response.json({ uploading: { id: 1 } }) });
  await handleMcp(call('metrika_offline_conversions_upload', { counter_id: 3, csv: 'ClientId,Target,DateTime\n1,buy,1700000000\n' }), f.impl);
  const form = f.calls[0].body as FormData;
  assert.ok(form instanceof FormData);
  assert.equal(await (form.get('file') as Blob).text(), 'ClientId,Target,DateTime\n1,buy,1700000000\n');
});

test('429 quota → isError with the specific advice, not retried', async () => {
  const f = fakeMetrika({
    'GET /stat/v1/data': () => Response.json({ code: 429, message: 'quota', errors: [{ error_type: 'quota_requests_by_counter_id', message: 'Quota exceeded' }] }, { status: 429 }),
  });
  const body = await (await handleMcp(call('metrika_report', { ids: [1], metrics: ['ym:s:visits'] }), f.impl)).json();
  const text = body.result.content[0].text as string;
  assert.equal(body.result.isError, true);
  assert.match(text, /HTTP 429/);
  assert.match(text, /5 минут/);
  assert.equal(f.calls.length, 1);
});

test('invalid token → reconnect advice', async () => {
  const f = fakeMetrika({
    'GET /management/v1/counters': () => Response.json({ code: 403, errors: [{ error_type: 'invalid_token', message: 'Invalid oauth_token' }] }, { status: 403 }),
  });
  const body = await (await handleMcp(call('metrika_counters_list', {}), f.impl)).json();
  assert.match(body.result.content[0].text, /переподключит/);
});

test('400 query_error → advice to narrow the report', async () => {
  const f = fakeMetrika({
    'GET /stat/v1/data': () => Response.json({ code: 400, errors: [{ error_type: 'query_error', message: 'too complex' }] }, { status: 400 }),
  });
  const body = await (await handleMcp(call('metrika_report', { ids: [1], metrics: ['ym:s:visits'] }), f.impl)).json();
  assert.match(body.result.content[0].text, /семплирование/);
});

test('YC handler decodes base64 body and returns the MCP response', async () => {
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const res = await handler({
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'OAuth t' },
    body: Buffer.from(payload).toString('base64'),
    isBase64Encoded: true,
  });
  assert.equal(res.statusCode, 200);
  assert.ok(JSON.parse(res.body).result.tools.length > 0);
});
