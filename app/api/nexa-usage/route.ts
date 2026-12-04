export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

// Live NEXA usage figures from Langfuse (Nexa-Prod), for the "Refresh now"
// button on /nexa-usage. It returns the same shape as
// app/nexa-usage/nexa-usage.json, using the same queries and tool mapping as
// the extraction script in the weekly refresh task. If you change one, change
// the other.
//
// Needs LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY (a Nexa-Prod project API
// key pair) and, optionally, LANGFUSE_BASE_URL. Queries go through the public
// Metrics API, which takes the same query objects as the Langfuse dashboards.

const BASE_URL = (process.env.LANGFUSE_BASE_URL || 'https://langfuse.netsoltech.com').replace(/\/+$/, '');
const FROM = '2026-11-29T19:00:00.000Z'; // 30 Nov 2026 00:00 PKT (NEXA go-live)
const PERIOD_FROM = '2026-11-30';

// The page is public, so one live pull is reused for a minute rather than
// sending a burst of queries to Langfuse for every click.
const CACHE_MS = 60_000;
let cache: { at: number; body: unknown } | null = null;
let inFlight: Promise<unknown> | null = null;

type Row = Record<string, unknown>;
const num = (r: Row | undefined, k: string) => Number(r?.[k] ?? 0) || 0;
const str = (r: Row, k: string) => String(r[k] ?? '');

type Filter = { column: string; type: string; operator: string; value: string[] };
type Query = {
  view: 'traces' | 'observations';
  metrics: Array<{ measure: string; aggregation: string }>;
  filters?: Filter[];
  dimensions?: Array<{ field: string }>;
  timeDimension?: { granularity: 'day' } | null;
};

function authHeader() {
  const pk = process.env.LANGFUSE_PUBLIC_KEY;
  const sk = process.env.LANGFUSE_SECRET_KEY;
  if (!pk || !sk) throw new Error('Langfuse API keys are not set (LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY).');
  return 'Basic ' + Buffer.from(`${pk}:${sk}`).toString('base64');
}

async function extract() {
  const auth = authHeader();
  const TO = new Date().toISOString();

  const lfq = async (query: Query): Promise<Row[]> => {
    const q = { filters: [], dimensions: [], timeDimension: null, fromTimestamp: FROM, toTimestamp: TO, orderBy: null, ...query };
    const r = await fetch(`${BASE_URL}/api/public/metrics?query=${encodeURIComponent(JSON.stringify(q))}`, {
      headers: { Authorization: auth },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Langfuse returned ${r.status}: ${text.slice(0, 200)}`);
    const j = JSON.parse(text) as { data?: Row[] };
    if (!Array.isArray(j.data)) throw new Error(`Unexpected Langfuse response: ${text.slice(0, 200)}`);
    return j.data;
  };

  const opt = (column: string, value: string[]): Filter => ({ column, type: 'stringOptions', operator: 'any of', value });
  const CT = [opt('name', ['chat-turn'])];
  const ERR = [opt('level', ['ERROR'])];
  const TOOL = [opt('type', ['TOOL'])];
  const day = { granularity: 'day' as const };
  const turnMetrics = [
    { measure: 'count', aggregation: 'count' },
    { measure: 'uniqueUserIds', aggregation: 'count' },
    { measure: 'uniqueSessionIds', aggregation: 'count' },
    { measure: 'latency', aggregation: 'p50' },
    { measure: 'latency', aggregation: 'p95' },
  ];

  const [tot, blocked, daily, dailyTok, dailyErr, errTot, tools, perUserDay, models, errBy] = await Promise.all([
    lfq({ view: 'traces', filters: CT, metrics: turnMetrics }),
    lfq({ view: 'traces', filters: [opt('name', ['chat-turn-blocked'])], metrics: [{ measure: 'count', aggregation: 'count' }] }),
    lfq({ view: 'traces', filters: CT, timeDimension: day, metrics: turnMetrics }),
    lfq({ view: 'observations', timeDimension: day, metrics: [{ measure: 'totalTokens', aggregation: 'sum' }] }),
    lfq({ view: 'observations', filters: ERR, timeDimension: day, metrics: [{ measure: 'traceId', aggregation: 'uniq' }] }),
    lfq({ view: 'observations', filters: ERR, metrics: [{ measure: 'traceId', aggregation: 'uniq' }] }),
    lfq({ view: 'observations', filters: TOOL, dimensions: [{ field: 'name' }], metrics: [{ measure: 'count', aggregation: 'count' }, { measure: 'latency', aggregation: 'p50' }] }),
    lfq({ view: 'traces', filters: CT, dimensions: [{ field: 'userId' }], timeDimension: day, metrics: [{ measure: 'count', aggregation: 'count' }] }),
    lfq({
      view: 'observations', filters: [opt('type', ['GENERATION'])], dimensions: [{ field: 'providedModelName' }],
      metrics: [{ measure: 'count', aggregation: 'count' }, { measure: 'totalTokens', aggregation: 'sum' }, { measure: 'totalCost', aggregation: 'sum' }, { measure: 'latency', aggregation: 'p50' }],
    }),
    lfq({ view: 'observations', filters: ERR, dimensions: [{ field: 'name' }], metrics: [{ measure: 'count', aggregation: 'count' }] }),
  ]);

  const CAT: Record<string, string[]> = {
    'Leave': ['check_leave_balance', 'open_leave_form', 'get_leave_history', 'open_leave_approval_form', 'get_leave_detail', 'open_leave_cancel_form'],
    'Policy & documents': ['search_documents', 'search_documents_for_person'],
    'Attendance': ['get_attendance', 'open_attendance_form', 'open_attendance_approval_form', 'open_work_punch', 'get_absents', 'check_in_status', 'get_time_update_history', 'open_late_sitting_form', 'open_late_sitting_approval_form'],
    'Perks & benefits': ['get_perks', 'get_allocations', 'get_rewards'],
    'Cafeteria menu': ['get_daily_menu', 'get_weekly_menu'],
    'Profile & org': ['get_my_profile', 'get_reporting_manager', 'get_experience', 'get_holidays'],
    'Travel': ['open_travel_approval_form', 'open_travel_form', 'get_travel_history'],
  };
  const catOf = (n: string) => Object.keys(CAT).find((c) => CAT[c].includes(n)) || 'Other';
  const kindOf = (n: string) => (/approval/.test(n) ? 'Manager approval' : n.startsWith('open_') ? 'Self-service request' : n.startsWith('search_documents') ? 'Policy search' : 'HRIS lookup');

  const toolRows = tools
    .map((t) => ({ tool: str(t, 'name'), category: catOf(str(t, 'name')), kind: kindOf(str(t, 'name')), calls: num(t, 'count_count'), p50_ms: Math.round(num(t, 'p50_latency')) }))
    .sort((a, b) => b.calls - a.calls);
  const sumCalls = (rows: typeof toolRows) => rows.reduce((s, t) => s + t.calls, 0);
  const categories = Object.keys(CAT).concat('Other')
    .map((c) => ({ calls: sumCalls(toolRows.filter((t) => t.category === c)), category: c }))
    .filter((r) => r.calls > 0)
    .sort((a, b) => b.calls - a.calls);
  const kinds = ['HRIS lookup', 'Policy search', 'Self-service request', 'Manager approval']
    .map((k) => ({ calls: sumCalls(toolRows.filter((t) => t.kind === k)), kind: k }));

  // Per-user engagement. Only aggregates are returned; no user ids leave this function.
  const per: Record<string, { days: number; turns: number }> = {};
  const first: Record<string, string> = {};
  perUserDay.filter((r) => num(r, 'count_count') > 0 && r.userId).forEach((r) => {
    const id = str(r, 'userId'), d = str(r, 'time_dimension');
    per[id] = per[id] || { days: 0, turns: 0 };
    per[id].days++;
    per[id].turns += num(r, 'count_count');
    if (!first[id] || d < first[id]) first[id] = d;
  });
  const users = Object.values(per);
  const bands: Record<string, number> = { '1 question': 0, '2–4': 0, '5–9': 0, '10+': 0 };
  users.forEach(({ turns: t }) => { bands[t === 1 ? '1 question' : t < 5 ? '2–4' : t < 10 ? '5–9' : '10+']++; });
  const engagement = Object.keys(bands).map((k) => ({ questions_per_user: k, users: bands[k] }));
  const newPerDay: Record<string, number> = {};
  Object.values(first).forEach((d) => (newPerDay[d] = (newPerDay[d] || 0) + 1));
  const returning = users.filter((u) => u.days >= 2).length;

  const tokByDay = Object.fromEntries(dailyTok.map((r) => [str(r, 'time_dimension'), num(r, 'sum_totalTokens')]));
  const errByDay = Object.fromEntries(dailyErr.map((r) => [str(r, 'time_dimension'), num(r, 'uniq_traceId')]));
  const dailyRows = daily.filter((r) => num(r, 'count_count') > 0).map((r) => {
    const d = str(r, 'time_dimension');
    return {
      active_users: num(r, 'count_uniqueUserIds'), date: d, failed_turns: errByDay[d] || 0, new_users: newPerDay[d] || 0,
      p50_s: +(num(r, 'p50_latency') / 1000).toFixed(1), p95_s: +(num(r, 'p95_latency') / 1000).toFixed(1),
      questions: num(r, 'count_count'), sessions: num(r, 'count_uniqueSessionIds'), tokens: tokByDay[d] || 0,
    };
  });

  const T = tot[0];
  const questions = num(T, 'count_count');
  if (!questions) throw new Error('Langfuse returned no chat turns for the period.');
  const tokens = models.reduce((s, m) => s + num(m, 'sum_totalTokens'), 0);
  const failed = num(errTot[0], 'uniq_traceId');
  const turnsSorted = users.map((u) => u.turns).sort((a, b) => a - b);
  const summary = [{
    blocked_turns: num(blocked[0], 'count_count'),
    failed_pct: +((100 * failed) / questions).toFixed(2),
    failed_turns: failed,
    hris_lookups: kinds[0].calls,
    logged_cost_usd: +models.reduce((s, m) => s + num(m, 'sum_totalCost'), 0).toFixed(4),
    manager_approvals: kinds[3].calls,
    median_questions_per_user: turnsSorted[Math.floor(turnsSorted.length / 2)] ?? 0,
    p50_s: +(num(T, 'p50_latency') / 1000).toFixed(1),
    p95_s: +(num(T, 'p95_latency') / 1000).toFixed(1),
    period_from: PERIOD_FROM,
    policy_searches: kinds[1].calls,
    questions,
    returning_pct: users.length ? +((100 * returning) / users.length).toFixed(1) : 0,
    returning_users: returning,
    self_service_requests: kinds[2].calls,
    sessions: num(T, 'count_uniqueSessionIds'),
    snapshot_at: TO,
    tokens,
    tokens_per_question: Math.round(tokens / questions),
    tool_calls: sumCalls(toolRows),
    users: num(T, 'count_uniqueUserIds'),
  }];
  const modelRows = models.filter((m) => m.providedModelName).map((m) => ({
    calls: num(m, 'count_count'), logged_cost_usd: +num(m, 'sum_totalCost').toFixed(4), model: str(m, 'providedModelName'),
    p50_ms: Math.round(num(m, 'p50_latency')), tokens: num(m, 'sum_totalTokens'),
  }));
  const errors = errBy.map((e) => ({ component: str(e, 'name'), errors: num(e, 'count_count') })).sort((a, b) => b.errors - a.errors);

  return { summary, daily: dailyRows, categories, kinds, engagement, models: modelRows, errors, tools: toolRows };
}

export async function GET() {
  if (cache && Date.now() - cache.at < CACHE_MS) return NextResponse.json(cache.body);
  try {
    inFlight ??= extract().finally(() => { inFlight = null; });
    const body = await inFlight;
    cache = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (err) {
    console.error('NEXA usage refresh failed:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Langfuse refresh failed' }, { status: 502 });
  }
}
