"use client";

import React, { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import snapshotData from './nexa-usage.json';

// NEXA usage dashboard. The numbers come from nexa-usage.json, a snapshot
// pulled from Langfuse (Nexa-Prod project, production) by an extraction script
// run in a signed-in browser. A weekly scheduled task refreshes the file and
// commits it, which redeploys the site. "Refresh now" pulls the same figures
// live from /api/nexa-usage for this viewer only; it doesn't change the file.
// Counts are cumulative from go-live (30 Nov 2026 00:00 PKT). Daily rows are
// grouped by UTC day.

type NexaData = typeof snapshotData;
type Daily = NexaData['daily'][number];

const int = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
const short = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : int(n);
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const pkt = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi',
});

const SERIES = ['#118BA1', '#07A5CB'];

function Card({ title, subtitle, className = '', children }: { title: string; subtitle?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col rounded-2xl border border-hairline bg-white p-5 ${className}`}>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {subtitle && <p className="mt-0.5 text-xs text-ink-tertiary">{subtitle}</p>}
      <div className="mt-4 flex flex-1 flex-col">{children}</div>
    </div>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-hairline bg-white p-5">
      <p className="text-xs font-medium text-ink-secondary">{label}</p>
      <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-ink">{value}</p>
      {note && <p className="mt-1 text-xs text-ink-tertiary">{note}</p>}
    </div>
  );
}

// Grouped columns by day, one bar per series.
function DailyColumns({ rows, series, format = int }: { rows: Daily[]; series: Array<{ key: keyof Daily; label: string }>; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.flatMap((r) => series.map((x) => Number(r[x.key]))));
  return (
    <div className="flex min-h-[220px] flex-1 flex-col">
      {series.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-4 text-xs text-ink-secondary">
          {series.map((x, i) => (
            <span key={String(x.key)} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[i] }} />{x.label}</span>
          ))}
        </div>
      )}
      <div className="flex flex-1 items-end gap-2 border-b border-hairline sm:gap-4">
        {rows.map((r) => (
          <div key={r.date} className="flex h-full min-w-0 flex-1 items-end justify-center gap-1" title={`${dayLabel(r.date)}: ${series.map((x) => `${x.label} ${format(Number(r[x.key]))}`).join(', ')}`}>
            {series.map((x, i) => (
              <div key={String(x.key)} className="flex h-full w-full max-w-[36px] flex-col items-center justify-end">
                <span className="mb-1 text-[11px] font-medium tabular-nums text-ink-secondary">{format(Number(r[x.key]))}</span>
                <div className="w-full rounded-t-[4px]" style={{ height: `${(Number(r[x.key]) / max) * 80}%`, background: SERIES[i] }} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2 sm:gap-4">
        {rows.map((r) => <span key={r.date} className="min-w-0 flex-1 truncate text-center text-[11px] text-ink-secondary">{dayLabel(r.date)}</span>)}
      </div>
    </div>
  );
}

function HBars({ items, color = '#118BA1', format = int }: { items: Array<{ label: string; value: number }>; color?: string; format?: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-3 text-xs" title={`${i.label}: ${format(i.value)}`}>
          <span className="w-36 shrink-0 truncate text-ink-secondary sm:w-44">{i.label}</span>
          <span className="relative h-5 flex-1">
            <span className="absolute inset-y-0 left-0 rounded-[4px]" style={{ width: `${Math.max(1, (i.value / max) * 100)}%`, background: color }} />
          </span>
          <span className="w-12 shrink-0 text-right font-medium tabular-nums text-ink">{format(i.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// Median and p95 response time by day as two lines.
function LatencyLines({ rows }: { rows: Daily[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = 220, m = { t: 16, r: 24, b: 26, l: 40 };
  const max = Math.ceil(Math.max(1, ...rows.map((r) => r.p95_s)) / 5) * 5;
  const x = (i: number) => m.l + (rows.length === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (rows.length - 1));
  const y = (v: number) => H - m.b - (v / max) * (H - m.t - m.b);
  const ticks = [0, max / 2, max];
  const lines: Array<{ key: 'p50_s' | 'p95_s'; label: string }> = [{ key: 'p50_s', label: 'Median' }, { key: 'p95_s', label: '95th percentile' }];
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-ink-secondary">
        {lines.map((l, i) => <span key={l.key} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[i] }} />{l.label}</span>)}
        {hover !== null && <span className="ml-auto tabular-nums text-ink">{dayLabel(rows[hover].date)}: {rows[hover].p50_s}s median, {rows[hover].p95_s}s p95</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Median and 95th percentile response time per day, in seconds">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke="#EDEDF0" />
            <text x={m.l - 6} y={y(t)} dy="0.35em" textAnchor="end" fontSize="11" fill="#6E6E73">{t}s</text>
          </g>
        ))}
        {lines.map((l, li) => (
          <g key={l.key}>
            <polyline fill="none" stroke={SERIES[li]} strokeWidth="2" points={rows.map((r, i) => `${x(i)},${y(r[l.key])}`).join(' ')} />
            {rows.map((r, i) => <circle key={r.date} cx={x(i)} cy={y(r[l.key])} r={hover === i ? 4.5 : 3} fill={SERIES[li]} />)}
          </g>
        ))}
        {rows.map((r, i) => (
          <g key={r.date}>
            <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#6E6E73">{dayLabel(r.date)}</text>
            <rect x={x(i) - (W - m.l - m.r) / Math.max(1, rows.length - 1) / 2} y={m.t} width={(W - m.l - m.r) / Math.max(1, rows.length - 1)} height={H - m.t - m.b} fill="transparent"
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
          </g>
        ))}
      </svg>
    </div>
  );
}

export function NexaUsageDashboard() {
  const [data, setData] = useState<NexaData>(snapshotData);
  const [live, setLive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = data.summary[0];
  const daily = data.daily;

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/nexa-usage', { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.summary?.length) throw new Error(body?.error || `Refresh failed (${res.status})`);
      setData(body as NexaData);
      setLive(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Image src="/transcend-logo.png" alt="Transcend AI Labs" width={381} height={134} priority className="h-7 w-auto" />
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void refresh()} disabled={refreshing}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-accent/10 px-4 text-sm font-medium text-accent-deep transition hover:bg-accent/15 disabled:opacity-60">
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> {refreshing ? 'Refreshing…' : 'Refresh now'}
            </button>
            <Link href="/" className="inline-flex h-10 items-center gap-2 rounded-full border border-hairline bg-white px-4 text-sm font-medium text-ink hover:bg-[#FAFAFA]">
              <ArrowLeft className="h-4 w-4" /> Use cases
            </Link>
          </div>
        </div>

        <div className="max-w-3xl">
          <h1 className="text-4xl font-bold tracking-tight text-accent md:text-[40px]">NEXA Usage</h1>
          <p className="mt-2 text-base leading-6 text-ink-secondary">
            Since NEXA went live on 30 Nov, <span className="font-semibold text-ink">{int(s.users)} employees</span> have handled HR queries in Teams without going to HR or the HRIS portal, asking <span className="font-semibold text-ink">{int(s.questions)} questions</span>. The top use is {data.categories[0]?.category.toLowerCase()}.
          </p>
          <p className="mt-1 text-xs text-ink-tertiary">
            Langfuse, Nexa-Prod project. {live ? `Live as of ${pkt(s.snapshot_at)} PKT.` : `Snapshot ${pkt(s.snapshot_at)} PKT, refreshed weekly.`}
          </p>
          {error && <p role="alert" className="mt-2 text-xs text-[#C4384A]">Couldn&apos;t refresh from Langfuse: {error} Showing the {live ? 'last live pull' : 'weekly snapshot'}.</p>}
        </div>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-ink">Adoption: what NEXA enables for employees</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Employees using NEXA" value={int(s.users)} note="unique users since launch" />
            <Kpi label="Questions answered" value={int(s.questions)} note={`in ${int(s.sessions)} sessions`} />
            <Kpi label="Live HRIS lookups" value={int(s.hris_lookups)} note="leave, attendance, perks, profile and more" />
            <Kpi label="HR policy searches" value={int(s.policy_searches)} note="from department SharePoint sites" />
            <Kpi label="Requests started in Teams" value={int(s.self_service_requests)} note={`plus ${int(s.manager_approvals)} approval forms opened`} />
            <Kpi label="Came back another day" value={int(s.returning_users)} note={`${Math.round(s.returning_pct)}% of users; median ${s.median_questions_per_user} questions each`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Active and new users by day" subtitle="UTC days. The latest day is partial.">
              <DailyColumns rows={daily} series={[{ key: 'active_users', label: 'Active users' }, { key: 'new_users', label: 'New users' }]} />
            </Card>
            <Card title="Questions by day" subtitle="Chat turns per UTC day.">
              <DailyColumns rows={daily} series={[{ key: 'questions', label: 'Questions' }]} />
            </Card>
            <Card title="What employees use NEXA for" subtitle="Tool calls by HR area. One question can trigger several calls.">
              <HBars items={data.categories.map((c) => ({ label: c.category, value: c.calls }))} />
            </Card>
            <Card title="Lookups, searches, requests and approvals" subtitle="Tool calls by type of action.">
              <HBars items={data.kinds.map((k) => ({ label: k.kind, value: k.calls }))} />
              <div className="mt-6 border-t border-hairline pt-4">
                <p className="mb-3 text-xs font-medium text-ink-secondary">Users by questions asked since launch</p>
                <HBars items={data.engagement.map((e) => ({ label: e.questions_per_user, value: e.users }))} color="#07A5CB" />
              </div>
            </Card>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-ink">Operations: speed, reliability and token use</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Kpi label="Median response time" value={`${s.p50_s}s`} note="per question, end to end" />
            <Kpi label="Slowest 5% take over" value={`${Math.round(s.p95_s)}s`} note="95th percentile" />
            <Kpi label="Questions that hit an error" value={int(s.failed_turns)} note={`${s.failed_pct.toFixed(1)}% of questions; ${s.blocked_turns} blocked by guardrails`} />
            <Kpi label="Tokens used" value={short(s.tokens)} note={`about ${short(s.tokens_per_question)} per question`} />
          </div>
          <p className="rounded-2xl border border-[#D98A00]/30 bg-[#D98A00]/5 px-4 py-3 text-sm text-ink-secondary">
            Cost is not shown. Langfuse has logged only ${s.logged_cost_usd.toFixed(2)} for {short(s.tokens)}{' '}tokens, so model pricing for gpt-6-luna isn&apos;t set up in Langfuse yet.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Response time by day" subtitle="Seconds per question, UTC days.">
              <LatencyLines rows={daily} />
            </Card>
            <Card title="Tokens by day" subtitle="All model calls, UTC days.">
              <DailyColumns rows={daily} series={[{ key: 'tokens', label: 'Tokens' }]} format={short} />
            </Card>
            <Card title="Where errors happen" subtitle="Error events by agent component. One failed question can log several.">
              <HBars items={data.errors.map((e) => ({ label: e.component, value: e.errors }))} color="#C4384A" />
            </Card>
            <Card title="Models" subtitle="Calls, tokens and median call time.">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs tabular-nums [&_td]:pr-4 [&_td:last-child]:pr-0 [&_th]:pr-4 [&_th:last-child]:pr-0 [&_td]:whitespace-nowrap">
                  <thead className="text-ink-tertiary"><tr><th className="py-2 font-medium">Model</th><th className="py-2 text-right font-medium">Calls</th><th className="py-2 text-right font-medium">Tokens</th><th className="py-2 text-right font-medium">Median ms</th></tr></thead>
                  <tbody>
                    {data.models.map((m) => (
                      <tr key={m.model} className="border-t border-hairline-soft"><td className="py-2 text-ink">{m.model}</td><td className="py-2 text-right">{int(m.calls)}</td><td className="py-2 text-right">{int(m.tokens)}</td><td className="py-2 text-right">{int(m.p50_ms)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
          <Card title="Every tool NEXA called" subtitle="Sorted by calls. Median times over 5 seconds are highlighted.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs tabular-nums [&_td]:pr-4 [&_td:last-child]:pr-0 [&_th]:pr-4 [&_th:last-child]:pr-0 [&_td]:whitespace-nowrap">
                <thead className="text-ink-tertiary"><tr><th className="py-2 font-medium">Tool</th><th className="py-2 font-medium">HR area</th><th className="py-2 font-medium">Type</th><th className="py-2 text-right font-medium">Calls</th><th className="py-2 text-right font-medium">Median ms</th></tr></thead>
                <tbody>
                  {data.tools.map((t) => (
                    <tr key={t.tool} className="border-t border-hairline-soft">
                      <td className="py-2 font-mono text-[11px] text-ink">{t.tool}</td><td className="py-2 text-ink-secondary">{t.category}</td><td className="py-2 text-ink-secondary">{t.kind}</td>
                      <td className="py-2 text-right">{int(t.calls)}</td>
                      <td className={`py-2 text-right ${t.p50_ms > 5000 ? 'font-semibold text-[#D98A00]' : ''}`}>{int(t.p50_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </section>

        <details className="rounded-2xl border border-hairline bg-white p-5 text-sm text-ink-secondary">
          <summary className="cursor-pointer font-medium text-ink">How these numbers are counted</summary>
          <ul className="mt-3 list-disc space-y-1 pl-5">
            <li>A question is one chat turn (a chat-turn trace in Langfuse). Users and sessions are distinct ids on those traces.</li>
            <li>Lookups, searches, requests and approval forms are NEXA tool calls, so they count actions, not questions. An approval form opened is not a completed approval.</li>
            <li>A question that hit an error is a chat turn with at least one error event. Blocked questions were stopped by guardrails.</li>
            <li>Response time is the full trace duration. Daily figures use UTC days, which start at 05:00 PKT.</li>
          </ul>
        </details>
      </div>
    </div>
  );
}
