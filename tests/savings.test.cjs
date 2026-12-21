/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};

const lib = require("../src/lib/grokBotSavings.ts");
const data = require("../src/data/grokBotSavings.json");
const config = require("../src/data/grokBotSavings.config.json");
const sync = () => import("../scripts/sync-savings.mjs");

const HEADER = "date,bot,business,task,evidence,role,hours,rate,value,credit,issues\n";
const csv = (...lines) => HEADER + lines.join("\n") + "\n";

test("committed savings JSON is valid and its totals add up", () => {
  assert.equal(lib.isSavingsData(data), true);
  const S = data.summary;
  const sum = (xs, k) => xs.reduce((a, x) => a + x[k], 0);
  const inMonth = (sumry) => data.tasks.filter((t) => sumry.start <= t.date && t.date <= sumry.as_of);
  const check = (sumry) => {
    const rows = inMonth(sumry);
    assert.equal(sumry.total, sum(rows, "value"));
    assert.equal(sumry.hours, sum(rows, "hours"));
    assert.equal(sumry.credited, rows.filter((t) => t.value > 0).length);
    assert.equal(Math.round(sum(sumry.by_role, "value") * 100), Math.round(sumry.total * 100));
    assert.equal(Math.round(sum(sumry.by_biz, "value") * 100), Math.round(sumry.total * 100));
  };
  check(S);
  for (const h of data.history ?? []) check(h);
  for (const t of data.tasks) assert.equal(t.value, Math.round(t.hours * t.rate * 100) / 100);
  assert.equal(S.spend, 300);
  assert.deepEqual(S.plans, [200, 100]);
});

test("CSV parser handles quotes, commas and blank lines", async () => {
  const { parseCsv } = await sync();
  const rows = parseCsv(csv('2026-11-02,Bot,Biz,"Task, with ""quotes""","/a, /b",Web developer,1,40,40,Full,', "", "\r\n"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].task, 'Task, with "quotes"');
  assert.equal(rows[0].evidence, "/a, /b");
  assert.deepEqual(parseCsv(HEADER), []);
});

test("sync math matches build_roi.py (proration, filters, breakdowns, $0 rows)", async () => {
  const { parseCsv, buildSavings } = await sync();
  const rows = parseCsv(csv(
    "2026-11-01,Bot,Biz A,Before the month,/x,Web developer,9,40,360,Full,",
    "2026-11-02,Bot,Biz A,Build,https://github.com/mvxswell/operator/pull/14,Web developer,4,40,160,Full,",
    "2026-11-02,Bot,Biz B,Drafts,/x,(no credit),0,0,0,None,Not posted yet",
    "2026-11-03,Bot,Biz B,Research,/x,Research VA,1.5,20,30.0,Full,Redo: v1",
    "2026-11-09,Bot,Biz B,Future row,/x,Research VA,1,20,20,Full,",
  ));
  const { data: d, problems } = buildSavings(rows, config, "2026-11-04");
  assert.deepEqual(problems, []);
  const S = d.summary;
  assert.equal(S.day, 3); assert.equal(S.days, 30);
  assert.equal(S.prorated, 30);
  assert.equal(d.tasks.length, 3, "rows before start and after as_of are dropped");
  assert.equal(S.total, 190); assert.equal(S.hours, 5.5); assert.equal(S.credited, 2);
  assert.equal(S.net_full, -110); assert.equal(S.net_pro, 160);
  assert.deepEqual(S.by_role.map((r) => r.label), ["Web developer", "Research VA"]);
  assert.deepEqual(S.by_biz, [{ label: "Biz A", value: 160, hours: 4 }, { label: "Biz B", value: 30, hours: 1.5 }]);
  // as_of is clamped to the month, like build_roi.py.
  assert.equal(buildSavings(rows, config, "2026-10-20").data.summary.day, 1);
  assert.equal(buildSavings(rows, config, "2027-01-01").data.summary.day, 30);
});

test("sync flags value or rate drift instead of silently trusting the CSV", async () => {
  const { parseCsv, buildSavings } = await sync();
  const { problems } = buildSavings(parseCsv(csv(
    "2026-11-02,Bot,Biz,Bad value,/x,Web developer,1,40,45,Full,",
    "2026-11-02,Bot,Biz,Bad rate,/x,Web developer,1,99,99,Full,",
    "2026-11-02,Bot,Biz,Unknown role,/x,Astronaut,1,10,10,Full,",
  )), config, "2026-11-02");
  assert.equal(problems.length, 3);
  assert.throws(() => buildSavings([{ date: "2026-11-02" }], config, "2026-11-02"), /missing column/);
});

test("box paths and private repo links never reach the public JSON", async () => {
  const { publicEvidence } = await sync();
  const pub = ["mvxswell/operator"];
  assert.deepEqual(publicEvidence("https://github.com/mvxswell/operator/pull/14", pub), { kind: "pr", label: "PR #14", href: "https://github.com/mvxswell/operator/pull/14" });
  assert.deepEqual(publicEvidence("https://github.com/mvxswell/secret/pull/3", pub), { kind: "pr", label: "PR (private repo)" });
  assert.equal(publicEvidence("/workspace/social/x.py (08:05)", pub).label, "File on the box");
  assert.equal(publicEvidence("repo commit 2026-11-02 (box)", pub).label, "Commit");
  const raw = JSON.stringify(data);
  assert.doesNotMatch(raw, /\/workspace\/|\.py\b|mvxswell\/bimmerquote/);
  for (const t of data.tasks) if (t.evidence.href) assert.match(t.evidence.href, /^https:\/\/github\.com\/(mvxswell\/operator|mvxswell\/tonnagecheck)\/pull\/\d+$/);
});

test("0 and 1 rows render a Month 1 in-progress state", async () => {
  const { parseCsv, buildSavings } = await sync();
  const empty = buildSavings(parseCsv(HEADER), config, "2026-11-02").data;
  assert.equal(lib.isSavingsData(empty), true);
  assert.equal(empty.summary.total, 0);
  assert.equal(lib.ratio(empty.summary.ratio_full), "–");
  assert.deepEqual(lib.monthStatus(empty.summary), { label: "Month 1 in progress · Day 1 of 30", inProgress: true, pct: 100 / 30 });
  const one = buildSavings(parseCsv(csv("2026-11-02,Bot,Biz,Only task,/x,Web developer,1,40,40,Full,")), config, "2026-11-02").data;
  assert.equal(lib.isSavingsData(one), true);
  assert.equal(one.summary.by_role.length, 1);
  assert.equal(lib.monthStatus({ ...one.summary, day: 30 }).label, "Month 1 complete · 30 days");
  const page = fs.readFileSync("src/components/savings/GrokBotSavings.tsx", "utf8");
  assert.match(page, /No tasks logged yet\./);
  assert.match(page, /s\.total > 0/);
});

const REV_HEADER = "date,business,source,amount,evidence,notes\n";
const revCsv = (...lines) => REV_HEADER + lines.join("\n") + "\n";
const TASK = csv("2026-11-02,Bot,Biz,Build,/x,Web developer,4,40,160,Full,");

test("revenue: no file means $0 revenue and return equals net", async () => {
  const { parseCsv, buildSavings } = await sync();
  const S = buildSavings(parseCsv(TASK), config, "2026-11-02").data.summary;
  assert.equal(S.revenue, 0); assert.equal(S.revenue_count, 0); assert.deepEqual(S.revenue_by_biz, []);
  assert.equal(S.return_full, S.net_full); assert.equal(S.return_full, -140);
  assert.equal(S.return_pro, 150);
  // Committed ledger through Dec 21, 2026: Month 2 in progress, Month 1 closed. Header-only revenue, so return equals net.
  assert.equal(data.summary.month, 2);
  assert.equal(data.summary.as_of, "2026-12-21");
  assert.equal(data.summary.day, 20);
  assert.equal(data.summary.days, 30);
  assert.equal(data.summary.prorated, 200);
  assert.equal(data.summary.total, 982.5);
  assert.equal(data.summary.hours, 30.5);
  assert.equal(data.summary.credited, 32);
  assert.equal(data.tasks.length, 246);
  assert.equal(data.tasks.filter((t) => t.value === 0).length, 46);
  assert.equal(data.summary.revenue, 0); assert.deepEqual(data.revenue, []);
  assert.equal(data.summary.return_full, 682.5); assert.equal(data.summary.net_full, 682.5);
  assert.equal(data.summary.return_pro, 782.5);
  assert.equal(data.summary.by_role.length, 3);
  assert.equal(data.summary.by_biz.length, 4);
  assert.deepEqual(Object.fromEntries(data.summary.by_biz.map((b) => [b.label, b.value])), {
    BimmerQuote: 262.5, ThinkOperator: 255, TonnageCheck: 240, Ops: 225,
  });
  for (const [label, value] of [["Data analyst", 600], ["SEO specialist", 262.5], ["Web developer", 120]]) {
    assert.equal(data.summary.by_role.find((r) => r.label === label).value, value, label);
  }
  assert.equal((data.history ?? []).length, 1);
  const M1 = data.history[0];
  assert.equal(M1.month, 1);
  assert.equal(M1.as_of, "2026-12-01");
  assert.equal(M1.day, 30);
  assert.equal(M1.days, 30);
  assert.equal(M1.prorated, 300);
  assert.equal(M1.total, 8076);
  assert.equal(M1.hours, 243.5);
  assert.equal(M1.credited, 168);
  assert.equal(M1.revenue, 0);
  assert.equal(M1.return_full, 7776); assert.equal(M1.net_full, 7776);
  assert.equal(M1.by_role.length, 11);
  assert.equal(M1.by_biz.length, 7);
  assert.deepEqual(Object.fromEntries(M1.by_biz.map((b) => [b.label, b.value])), {
    BimmerQuote: 3062.5, ThinkOperator: 1767.5, TonnageCheck: 1507.5, Ops: 728, "Survival book": 577, "X / social": 360, Normii: 73.5,
  });
  for (const [label, value] of [["Web developer", 2620], ["Data analyst", 2115], ["SEO specialist", 1137.5]]) {
    assert.equal(M1.by_role.find((r) => r.label === label).value, value, label);
  }
  for (const label of ["Book layout", "Book editor", "Graphic designer", "Project manager (spec + review)", "Market research analyst", "Web developer"]) {
    assert.ok(M1.by_role.some((r) => r.label === label), label);
  }
  for (const label of ["Survival book", "Ops", "Normii"]) {
    assert.ok(M1.by_biz.some((b) => b.label === label), label);
  }
  assert.equal(lib.monthStatus(M1).label, "Month 1 complete · 30 days");
  assert.equal(lib.monthStatus(data.summary).label, "Month 2 in progress · Day 20 of 30");
});

test("revenue: header-only file is valid and counts nothing", async () => {
  const { parseCsv, buildSavings } = await sync();
  const d = buildSavings(parseCsv(TASK), config, "2026-11-02", parseCsv(REV_HEADER)).data;
  assert.equal(lib.isSavingsData(d), true);
  assert.equal(d.summary.revenue, 0); assert.deepEqual(d.revenue, []);
});

test("revenue: a valid received row is added to return, not to savings", async () => {
  const { parseCsv, buildSavings } = await sync();
  const d = buildSavings(parseCsv(TASK), config, "2026-11-04", parseCsv(revCsv(
    "2026-11-03,Survival book,Book sale (KDP),12.345,https://github.com/mvxswell/operator/pull/14,first sale",
    "2026-11-03,BimmerQuote,Stripe payment,50,/workspace/receipts/stripe.txt,",
    "2026-11-01,BimmerQuote,Before the month,999,/x,",
    "2026-11-09,BimmerQuote,After as-of,999,/x,",
  ))).data;
  assert.equal(lib.isSavingsData(d), true);
  const S = d.summary;
  assert.equal(S.total, 160, "savings unchanged");
  assert.equal(S.revenue, 62.35); assert.equal(S.revenue_count, 2);
  assert.deepEqual(S.revenue_by_biz.map((b) => b.label), ["BimmerQuote", "Survival book"]);
  assert.equal(S.net_full, -140, "net_full stays savings - spend");
  assert.equal(S.return_full, Math.round((160 + 62.35 - 300) * 100) / 100);
  assert.equal(S.return_pro, Math.round((160 + 62.35 - 30) * 100) / 100);
  assert.equal(d.revenue[0].evidence.label, "PR #14");
  assert.equal(d.revenue[1].evidence.label, "File on the box");
  assert.doesNotMatch(JSON.stringify(d.revenue), /\/workspace\//);
});

test("revenue: rows with amount <= 0, a bad amount, or no evidence are rejected", async () => {
  const { parseCsv, buildSavings } = await sync();
  const run = (line) => () => buildSavings(parseCsv(TASK), config, "2026-11-02", parseCsv(revCsv(line)));
  assert.throws(run("2026-11-02,Biz,Refund,0,/x,"), /positive received amount/);
  assert.throws(run("2026-11-02,Biz,Refund,-5,/x,"), /positive received amount/);
  assert.throws(run("2026-11-02,Biz,Sale,lots,/x,"), /positive received amount/);
  assert.throws(run("2026-11-02,Biz,Sale,,/x,"), /positive received amount/);
  assert.throws(run("2026-11-02,Biz,Pledge,100,,pending"), /no evidence/);
  assert.throws(() => buildSavings(parseCsv(TASK), config, "2026-11-02", [{ date: "2026-11-02", amount: "1" }]), /missing column/);
  // Outside the month window a row is skipped, like build_roi.py.
  assert.doesNotThrow(run("2026-10-30,Biz,Old,0,,"));
});

test("page keeps savings and revenue separate and labels total return", () => {
  const page = fs.readFileSync("src/components/savings/GrokBotSavings.tsx", "utf8");
  for (const label of [">Spend<", ">Savings <", ">Revenue earned<", ">Total return<"]) assert.ok(page.includes(label), label);
  assert.match(page, /savings \+ revenue − \{usd\(s\.spend\)\}/);
  assert.match(page, /\{data\.revenue\.length \? \(/, "ledger only renders with entries");
  assert.match(page, /Revenue counts only money actually received, with evidence/);
  assert.match(page, /Pending, invoiced, pledged or projected money never counts/);
});

test("formatters", () => {
  assert.equal(lib.usd(1009.5), "$1,009.50");
  assert.equal(lib.usd(300), "$300");
  assert.equal(lib.usd(-110, false), "−$110");
  assert.equal(lib.ratio(1009.5 / 300), "3.4x");
  assert.equal(lib.ratio(100.95), "101x");
  assert.equal(lib.niceDate("2026-12-01", true), "Dec 1, 2026");
  assert.equal(lib.safeHref("javascript:alert(1)"), "");
  assert.equal(lib.safeHref("http://example.com"), "");
});

test("page says Estimates, cites every rate source, and keeps CSS scoped", () => {
  const page = fs.readFileSync("src/components/savings/GrokBotSavings.tsx", "utf8");
  assert.match(page, /className="chip est">Estimates</);
  assert.match(page, /Estimates, not invoices\./);
  assert.doesNotMatch(page, /^"use client"/m, "server-rendered, no client JS");
  for (const r of data.rates) assert.ok(data.sources.some((s) => s.key === r.source), `rate ${r.role} has a cited source`);
  for (const s of data.sources) assert.match(s.href, /^https:\/\/(www\.upwork\.com|www\.the-efa\.org|www\.bls\.gov)\//);
  const css = fs.readFileSync("src/app/grok-bot-savings-tracker/savings.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of css.match(/(?:^|})\s*([^@{}][^{}]*)\{/g) ?? []) {
    const selectors = rule.replace(/^}?\s*/, "").slice(0, -1).trim();
    if (selectors.startsWith("@")) continue;
    if (/^(?:\d+%|to|from)(?:\s*,\s*(?:\d+%|to|from))*$/.test(selectors)) continue;
    for (const sel of selectors.split(",")) assert.ok(sel.trim().startsWith(".gb-savings"), `unscoped selector: ${sel}`);
  }
  for (const name of css.matchAll(/@keyframes\s+([\w-]+)/g)) assert.ok(name[1].startsWith("gb-"), name[1]);
});

test("launched: indexable, in the sitemap, not in the nav, no extra CSP origin", async () => {
  const route = fs.readFileSync("src/app/grok-bot-savings-tracker/page.tsx", "utf8");
  assert.match(route, /const LAUNCHED = true;/);
  assert.match(route, /robots: LAUNCHED \? undefined : \{ index: false, follow: false \}/);
  assert.match(route, /alternates: \{ canonical: url \}/);
  assert.match(fs.readFileSync("src/app/sitemap.ts", "utf8"), /\{ path: "\/grok-bot-savings-tracker" \}/);
  assert.doesNotMatch(fs.readFileSync("src/components/Nav.tsx", "utf8"), /grok-bot-savings-tracker/);
  const { ROUTE_CONNECT_ORIGINS } = await import("../scripts/secure-export.mjs");
  assert.equal(ROUTE_CONNECT_ORIGINS["grok-bot-savings-tracker"], undefined);
});
