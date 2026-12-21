// First Country In — Act 1 backend (Cloudflare Pages Function + D1)
//
// Act 1: 20 days. One secret vote per visitor per day. At each daily reveal
// (00:00 UTC) that day's votes are added to a running total and the standings
// are updated. After day 20 the top 100 are locked in for Act 2.
//
// GET    /api/state            game state for this visitor
// POST   /api/vote   {id, reason}   today's vote (changeable until the reveal)
// DELETE /api/vote             withdraw today's vote
// POST   /api/guess  {id}      guess today's most-voted country (locked once made)
// POST   /api/boost  {id}      one boost a day
// GET    /api/reasons          reasons from recent reveals, ranked by hearts
// POST   /api/heart  {rid}     heart / un-heart a reason

const COUNTRIES = [
  ["004","Afghanistan"],
  ["008","Albania"],
  ["012","Algeria"],
  ["024","Angola"],
  ["032","Argentina"],
  ["051","Armenia"],
  ["036","Australia"],
  ["040","Austria"],
  ["031","Azerbaijan"],
  ["044","Bahamas"],
  ["050","Bangladesh"],
  ["112","Belarus"],
  ["056","Belgium"],
  ["084","Belize"],
  ["204","Benin"],
  ["064","Bhutan"],
  ["068","Bolivia"],
  ["070","Bosnia and Herzegovina"],
  ["072","Botswana"],
  ["076","Brazil"],
  ["096","Brunei"],
  ["100","Bulgaria"],
  ["854","Burkina Faso"],
  ["108","Burundi"],
  ["116","Cambodia"],
  ["120","Cameroon"],
  ["124","Canada"],
  ["140","Central African Republic"],
  ["148","Chad"],
  ["152","Chile"],
  ["156","China"],
  ["170","Colombia"],
  ["178","Congo"],
  ["188","Costa Rica"],
  ["191","Croatia"],
  ["192","Cuba"],
  ["196","Cyprus"],
  ["203","Czechia"],
  ["208","Denmark"],
  ["262","Djibouti"],
  ["214","Dominican Republic"],
  ["180","DR Congo"],
  ["626","East Timor"],
  ["218","Ecuador"],
  ["818","Egypt"],
  ["222","El Salvador"],
  ["226","Equatorial Guinea"],
  ["232","Eritrea"],
  ["233","Estonia"],
  ["748","Eswatini"],
  ["231","Ethiopia"],
  ["238","Falkland Islands"],
  ["242","Fiji"],
  ["246","Finland"],
  ["250","France"],
  ["266","Gabon"],
  ["270","Gambia"],
  ["268","Georgia"],
  ["276","Germany"],
  ["288","Ghana"],
  ["300","Greece"],
  ["304","Greenland"],
  ["320","Guatemala"],
  ["324","Guinea"],
  ["624","Guinea-Bissau"],
  ["328","Guyana"],
  ["332","Haiti"],
  ["340","Honduras"],
  ["348","Hungary"],
  ["352","Iceland"],
  ["356","India"],
  ["360","Indonesia"],
  ["364","Iran"],
  ["368","Iraq"],
  ["372","Ireland"],
  ["376","Israel"],
  ["380","Italy"],
  ["384","Ivory Coast"],
  ["388","Jamaica"],
  ["392","Japan"],
  ["400","Jordan"],
  ["398","Kazakhstan"],
  ["404","Kenya"],
  ["x-kosovo","Kosovo"],
  ["414","Kuwait"],
  ["417","Kyrgyzstan"],
  ["418","Laos"],
  ["428","Latvia"],
  ["422","Lebanon"],
  ["426","Lesotho"],
  ["430","Liberia"],
  ["434","Libya"],
  ["440","Lithuania"],
  ["442","Luxembourg"],
  ["450","Madagascar"],
  ["454","Malawi"],
  ["458","Malaysia"],
  ["466","Mali"],
  ["478","Mauritania"],
  ["484","Mexico"],
  ["498","Moldova"],
  ["496","Mongolia"],
  ["499","Montenegro"],
  ["504","Morocco"],
  ["508","Mozambique"],
  ["104","Myanmar"],
  ["516","Namibia"],
  ["524","Nepal"],
  ["528","Netherlands"],
  ["540","New Caledonia"],
  ["554","New Zealand"],
  ["558","Nicaragua"],
  ["562","Niger"],
  ["566","Nigeria"],
  ["408","North Korea"],
  ["807","North Macedonia"],
  ["x-n-cyprus","Northern Cyprus"],
  ["578","Norway"],
  ["512","Oman"],
  ["586","Pakistan"],
  ["275","Palestine"],
  ["591","Panama"],
  ["598","Papua New Guinea"],
  ["600","Paraguay"],
  ["604","Peru"],
  ["608","Philippines"],
  ["616","Poland"],
  ["620","Portugal"],
  ["630","Puerto Rico"],
  ["634","Qatar"],
  ["642","Romania"],
  ["643","Russia"],
  ["646","Rwanda"],
  ["682","Saudi Arabia"],
  ["686","Senegal"],
  ["688","Serbia"],
  ["694","Sierra Leone"],
  ["703","Slovakia"],
  ["705","Slovenia"],
  ["090","Solomon Islands"],
  ["706","Somalia"],
  ["x-somaliland","Somaliland"],
  ["710","South Africa"],
  ["410","South Korea"],
  ["728","South Sudan"],
  ["724","Spain"],
  ["144","Sri Lanka"],
  ["729","Sudan"],
  ["740","Suriname"],
  ["752","Sweden"],
  ["756","Switzerland"],
  ["760","Syria"],
  ["158","Taiwan"],
  ["762","Tajikistan"],
  ["834","Tanzania"],
  ["764","Thailand"],
  ["768","Togo"],
  ["780","Trinidad and Tobago"],
  ["788","Tunisia"],
  ["792","Turkey"],
  ["795","Turkmenistan"],
  ["800","Uganda"],
  ["804","Ukraine"],
  ["784","United Arab Emirates"],
  ["826","United Kingdom"],
  ["840","United States"],
  ["858","Uruguay"],
  ["860","Uzbekistan"],
  ["548","Vanuatu"],
  ["862","Venezuela"],
  ["704","Vietnam"],
  ["732","Western Sahara"],
  ["887","Yemen"],
  ["894","Zambia"],
  ["716","Zimbabwe"]
];
const NAME = {};
COUNTRIES.forEach(([id, n]) => { NAME[id] = n; });

const EPOCH = Date.UTC(2026, 11, 1);
const ACT1_DAYS = 20;
const CUT = 100;
const MAX_VOTERS_PER_IP = 5;   // per day
const REASON_MAX = 140;
const BOOST_MIN = 3;           // most-boosted country needs at least this many boosts to double its day

function dayMs(env) { const v = parseInt(env.DAY_MS || "", 10); return v > 0 ? v : 86400000; }
function dayNum(env) { return Math.max(1, Math.floor((Date.now() - EPOCH) / dayMs(env)) + 1); }
function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
function hash32(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS votes (voter TEXT, round INTEGER, cid TEXT, ip TEXT, vc TEXT, ts INTEGER, PRIMARY KEY (voter, round))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS guesses (voter TEXT, round INTEGER, cid TEXT, PRIMARY KEY (voter, round))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS boosts (voter TEXT, round INTEGER, cid TEXT, PRIMARY KEY (voter, round))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily (round INTEGER, cid TEXT, votes INTEGER, raw INTEGER, PRIMARY KEY (round, cid))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS reveals (round INTEGER PRIMARY KEY, ranks TEXT, daytop TEXT, boosted TEXT, boosts INTEGER, total INTEGER, entered TEXT, dropped TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS streaks (voter TEXT PRIMARY KEY, streak INTEGER, best INTEGER, last_round INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS reasons (rid INTEGER PRIMARY KEY AUTOINCREMENT, voter TEXT, round INTEGER, cid TEXT, text TEXT, ts INTEGER, hearts INTEGER DEFAULT 0, UNIQUE (voter, round))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS hearts (voter TEXT, rid INTEGER, PRIMARY KEY (voter, rid))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS presence (vid TEXT PRIMARY KEY, ts INTEGER)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS i_votes_round ON votes (round)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS i_votes_cid ON votes (cid)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS i_reasons_round ON reasons (round)`),
  ]);
}
async function migrate(db) {
  if (await getMeta(db, "mig_vc") === "1") return;
  try { await db.prepare(`ALTER TABLE votes ADD COLUMN vc TEXT`).run(); } catch (e) { /* already there */ }
  await setMeta(db, "mig_vc", "1");
}
async function getMeta(db, k) { const r = await db.prepare(`SELECT v FROM meta WHERE k=?`).bind(k).first(); return r ? r.v : null; }
async function setMeta(db, k, v) { await db.prepare(`INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, String(v)).run(); }

// Round 1 starts the first time the site is opened.
async function currentRound(db, env) {
  let start = parseInt(await getMeta(db, "start") || "0", 10);
  if (!start) { start = dayNum(env); await setMeta(db, "start", start); }
  return dayNum(env) - start + 1;
}
async function revealedUpTo(db) { return parseInt(await getMeta(db, "revealed") || "0", 10); }

async function resolve(db, env) {
  const round = await currentRound(db, env);
  const done = await revealedUpTo(db);
  const target = Math.min(round - 1, ACT1_DAYS);
  if (done >= target) return;

  const now = Date.now();
  const lock = parseInt(await getMeta(db, "lock") || "0", 10);
  if (lock > now) return;
  await setMeta(db, "lock", now + 15000);
  try {
    for (let r = done + 1; r <= target; r++) {
      const vt = await db.prepare(`SELECT cid, COUNT(*) AS c FROM votes WHERE round=? GROUP BY cid`).bind(r).all();
      const raw = {}; let total = 0;
      (vt.results || []).forEach((x) => { if (NAME[x.cid]) { raw[x.cid] = x.c; total += x.c; } });

      const bt = await db.prepare(`SELECT cid, COUNT(*) AS c FROM boosts WHERE round=? GROUP BY cid ORDER BY c DESC`).bind(r).all();
      const bRows = (bt.results || []).filter((x) => NAME[x.cid]);
      let boosted = null, boosts = 0;
      if (bRows.length && bRows[0].c >= BOOST_MIN && !(bRows[1] && bRows[1].c === bRows[0].c)) { boosted = bRows[0].cid; boosts = bRows[0].c; }
      else if (bRows.length) { boosts = bRows[0].c; }

      const eff = {};
      Object.keys(raw).forEach((cid) => { eff[cid] = raw[cid] * (cid === boosted ? 2 : 1); });

      const stmts = [];
      Object.keys(raw).forEach((cid) => {
        stmts.push(db.prepare(`INSERT OR REPLACE INTO daily (round, cid, votes, raw) VALUES (?,?,?,?)`).bind(r, cid, eff[cid], raw[cid]));
      });
      if (stmts.length) await db.batch(stmts);

      // running totals after this day
      const tt = await db.prepare(`SELECT cid, SUM(votes) AS t FROM daily WHERE round<=? GROUP BY cid`).bind(r).all();
      const tot = {};
      (tt.results || []).forEach((x) => { if (NAME[x.cid] && x.t > 0) tot[x.cid] = x.t; });

      let ranked = Object.keys(tot).sort((a, b) => tot[b] - tot[a] || (eff[b] || 0) - (eff[a] || 0) || hash32(r + ":" + a) - hash32(r + ":" + b));
      // final day: if fewer than 100 countries have votes, draw the rest at random
      if (r === ACT1_DAYS && ranked.length < CUT) {
        const have = new Set(ranked);
        const rest = COUNTRIES.map((c) => c[0]).filter((id) => !have.has(id)).sort((a, b) => hash32("draw:" + a) - hash32("draw:" + b));
        ranked = ranked.concat(rest.slice(0, CUT - ranked.length));
      }
      const ranks = {};
      ranked.forEach((cid, i) => { ranks[cid] = i + 1; });

      const prevRow = r > 1 ? await db.prepare(`SELECT ranks FROM reveals WHERE round=?`).bind(r - 1).first() : null;
      const prev = prevRow ? JSON.parse(prevRow.ranks || "{}") : {};
      const entered = ranked.filter((cid) => ranks[cid] <= CUT && !(prev[cid] && prev[cid] <= CUT));
      const dropped = Object.keys(prev).filter((cid) => prev[cid] <= CUT && !(ranks[cid] && ranks[cid] <= CUT));

      const daytop = Object.keys(raw).sort((a, b) => raw[b] - raw[a] || hash32(r + "t" + a) - hash32(r + "t" + b))
        .slice(0, 5).map((cid) => ({ id: cid, v: raw[cid], x2: cid === boosted }));
      const maxRaw = daytop.length ? daytop[0].v : 0;
      const tops = new Set(Object.keys(raw).filter((cid) => raw[cid] === maxRaw && maxRaw > 0));

      const s2 = [db.prepare(`INSERT OR REPLACE INTO reveals (round, ranks, daytop, boosted, boosts, total, entered, dropped) VALUES (?,?,?,?,?,?,?,?)`)
        .bind(r, JSON.stringify(ranks), JSON.stringify(daytop), boosted, boosts, total, JSON.stringify(entered), JSON.stringify(dropped))];

      const gs = await db.prepare(`SELECT g.voter, g.cid, s.streak, s.best, s.last_round FROM guesses g LEFT JOIN streaks s ON s.voter=g.voter WHERE g.round=?`).bind(r).all();
      for (const g of gs.results || []) {
        const right = tops.has(g.cid);
        const p = g.last_round === r - 1 ? (g.streak || 0) : 0;
        const s = right ? p + 1 : 0;
        s2.push(db.prepare(`INSERT INTO streaks (voter, streak, best, last_round) VALUES (?,?,?,?)
          ON CONFLICT(voter) DO UPDATE SET streak=excluded.streak, best=MAX(streaks.best, excluded.best), last_round=excluded.last_round`)
          .bind(g.voter, s, Math.max(s, g.best || 0), r));
      }
      s2.push(db.prepare(`INSERT INTO meta (k,v) VALUES ('revealed',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(String(r)));
      await db.batch(s2);
    }
  } finally {
    await setMeta(db, "lock", "0");
  }
}

async function state(db, env, voter) {
  const round = await currentRound(db, env);
  const done = await revealedUpTo(db);
  const over = done >= ACT1_DAYS;
  const open = round >= 1 && round <= ACT1_DAYS && !over;

  let standings = [], last = null;
  if (done > 0) {
    const rv = await db.prepare(`SELECT * FROM reveals WHERE round=?`).bind(done).first();
    const pv = done > 1 ? await db.prepare(`SELECT ranks FROM reveals WHERE round=?`).bind(done - 1).first() : null;
    const ranks = JSON.parse((rv && rv.ranks) || "{}"), prev = pv ? JSON.parse(pv.ranks || "{}") : {};
    const tt = await db.prepare(`SELECT cid, SUM(votes) AS t FROM daily GROUP BY cid`).all();
    const tot = {}; (tt.results || []).forEach((x) => { tot[x.cid] = x.t; });
    standings = Object.keys(ranks).map((cid) => ({ id: cid, rank: ranks[cid], prev: prev[cid] || null, total: tot[cid] || 0 }))
      .sort((a, b) => a.rank - b.rank);
    if (rv) last = { day: rv.round, daytop: JSON.parse(rv.daytop || "[]"), boosted: rv.boosted, boosts: rv.boosts, total: rv.total,
      entered: JSON.parse(rv.entered || "[]"), dropped: JSON.parse(rv.dropped || "[]") };
  }
  const allVotes = ((await db.prepare(`SELECT SUM(votes) AS t FROM daily`).first()) || {}).t || 0;
  const totalVotes = ((await db.prepare(`SELECT COUNT(*) AS c FROM votes`).first()) || {}).c || 0;
  const online = ((await db.prepare(`SELECT COUNT(*) AS c FROM presence WHERE ts > ?`).bind(Date.now() - 45000).first()) || {}).c || 0;
  let activeNations = [];
  if (done > 0) {
    const an = await db.prepare(`SELECT vc, COUNT(*) AS c FROM votes WHERE round<=? AND vc IS NOT NULL GROUP BY vc ORDER BY c DESC LIMIT 5`).bind(done).all();
    activeNations = (an.results || []).map((x) => ({ vc: x.vc, n: x.c }));
  }
  const tv = open ? await db.prepare(`SELECT COUNT(*) AS c FROM votes WHERE round=?`).bind(round).first() : null;
  const tb = open ? await db.prepare(`SELECT COUNT(*) AS c FROM boosts WHERE round=?`).bind(round).first() : null;

  const you = { vote: null, reason: "", guess: null, boost: null, streak: 0, best: 0, lastGuess: null, lastGuessRight: false };
  if (voter) {
    if (open) {
      const v = await db.prepare(`SELECT cid FROM votes WHERE voter=? AND round=?`).bind(voter, round).first();
      const rs = await db.prepare(`SELECT text FROM reasons WHERE voter=? AND round=?`).bind(voter, round).first();
      const g = await db.prepare(`SELECT cid FROM guesses WHERE voter=? AND round=?`).bind(voter, round).first();
      const b = await db.prepare(`SELECT cid FROM boosts WHERE voter=? AND round=?`).bind(voter, round).first();
      you.vote = v ? v.cid : null; you.reason = rs ? rs.text : ""; you.guess = g ? g.cid : null; you.boost = b ? b.cid : null;
    }
    const s = await db.prepare(`SELECT streak, best, last_round FROM streaks WHERE voter=?`).bind(voter).first();
    you.streak = s && s.last_round === done ? s.streak : 0;
    you.best = s ? s.best : 0;
    if (last) {
      const lg = await db.prepare(`SELECT cid FROM guesses WHERE voter=? AND round=?`).bind(voter, last.day).first();
      if (lg) {
        you.lastGuess = lg.cid;
        const max = last.daytop.length ? last.daytop[0].v : 0;
        you.lastGuessRight = max > 0 && last.daytop.some((t) => t.id === lg.cid && t.v === max);
      }
    }
  }
  return {
    day: Math.max(1, Math.min(round, ACT1_DAYS)), days: ACT1_DAYS, cut: CUT, open, over, revealed: done,
    nextAt: open ? EPOCH + dayNum(env) * dayMs(env) : null, now: Date.now(),
    total: COUNTRIES.length, standings, last, allVotes, totalVotes, online, activeNations,
    votesToday: tv ? tv.c : 0, boostsToday: tb ? tb.c : 0, you,
  };
}

async function reasons(db, env, voter) {
  const done = await revealedUpTo(db);
  const { results } = await db.prepare(
    `SELECT rid, round, cid, text, hearts FROM reasons
     WHERE round <= ? AND (round >= ? OR hearts >= 3)
     ORDER BY hearts DESC, ts DESC LIMIT 60`
  ).bind(done, done - 1).all();
  let mine = new Set();
  if (voter) {
    const h = await db.prepare(`SELECT rid FROM hearts WHERE voter=?`).bind(voter).all();
    mine = new Set((h.results || []).map((x) => x.rid));
  }
  return { items: (results || []).map((r) => ({ rid: r.rid, day: r.round, id: r.cid, text: r.text, hearts: r.hearts, liked: mine.has(r.rid) })) };
}

function cleanText(t) { return String(t || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, REASON_MAX); }

export async function onRequest({ request, env }) {
  const db = env.DB;
  if (!db) return json({ error: "Database not connected (binding DB missing)" }, 500);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;
  const voter = ((request.headers.get("x-voter-id") || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64)) || null;
  let body = {};
  if (m === "POST") { try { body = await request.json(); } catch (e) {} }

  try {
    await ensureSchema(db);
    await migrate(db);
    await resolve(db, env);
    const round = await currentRound(db, env);
    const open = round >= 1 && round <= ACT1_DAYS && (await revealedUpTo(db)) < ACT1_DAYS;
    const needVoter = () => voter ? null : json({ error: "missing visitor id" }, 400);
    const closed = () => open ? null : json({ error: "Act 1 voting is closed" }, 409);

    if (path === "/api/state" && m === "GET") {
      if (voter) {
        try { await db.prepare(`INSERT INTO presence (vid, ts) VALUES (?,?) ON CONFLICT(vid) DO UPDATE SET ts=excluded.ts`).bind(voter, Date.now()).run(); } catch (e) {}
        if (Math.random() < 0.05) { try { await db.prepare(`DELETE FROM presence WHERE ts < ?`).bind(Date.now() - 300000).run(); } catch (e) {} }
      }
      return json(await state(db, env, voter));
    }
    if (path === "/api/reasons" && m === "GET") return json(await reasons(db, env, voter));

    if (path === "/api/origins" && m === "GET") {
      const done = await revealedUpTo(db);
      const id = String(url.searchParams.get("id") || "");
      if (!NAME[id] || done < 1) return json({ id, backers: [] });
      const r = await db.prepare(`SELECT vc, COUNT(*) AS c FROM votes WHERE cid=? AND round<=? AND vc IS NOT NULL GROUP BY vc ORDER BY c DESC LIMIT 5`).bind(id, done).all();
      return json({ id, backers: (r.results || []).map((x) => ({ vc: x.vc, n: x.c })) });
    }

    if (path === "/api/admin" && m === "GET") {
      const key = request.headers.get("x-admin-key") || url.searchParams.get("key") || "";
      if (!env.ADMIN_KEY) return json({ error: "Admin not set up (ADMIN_KEY missing)" }, 503);
      if (key !== env.ADMIN_KEY) return json({ error: "Wrong key" }, 401);
      const live = await db.prepare(`SELECT cid, COUNT(*) AS c FROM votes WHERE round=? GROUP BY cid ORDER BY c DESC`).bind(round).all();
      const liveTally = (live.results || []).filter((x) => NAME[x.cid]).map((x) => ({ id: x.cid, v: x.c }));
      const go = await db.prepare(`SELECT cid, COUNT(*) AS c FROM guesses WHERE round=? GROUP BY cid ORDER BY c DESC LIMIT 10`).bind(round).all();
      const guessTally = (go.results || []).filter((x) => NAME[x.cid]).map((x) => ({ id: x.cid, v: x.c }));
      const orig = await db.prepare(`SELECT vc, COUNT(*) AS c FROM votes WHERE round=? AND vc IS NOT NULL GROUP BY vc ORDER BY c DESC LIMIT 10`).bind(round).all();
      const todayOrigins = (orig.results || []).map((x) => ({ vc: x.vc, n: x.c }));
      const bo = await db.prepare(`SELECT cid, COUNT(*) AS c FROM boosts WHERE round=? GROUP BY cid ORDER BY c DESC LIMIT 5`).bind(round).all();
      const boostTally = (bo.results || []).filter((x) => NAME[x.cid]).map((x) => ({ id: x.cid, v: x.c }));
      const st = await state(db, env, null);
      return json({ day: st.day, days: ACT1_DAYS, open: open, votesToday: st.votesToday, boostsToday: st.boostsToday,
        liveTally, guessTally, boostTally, todayOrigins, standings: st.standings });
    }

    if (path === "/api/vote" && m === "POST") {
      const e = needVoter() || closed(); if (e) return e;
      const id = String(body.id || "");
      if (!NAME[id]) return json({ error: "Unknown country" }, 400);
      const ip = await sha((request.headers.get("cf-connecting-ip") || "local") + ":" + round);
      const vc = (request.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || null;
      const already = await db.prepare(`SELECT 1 FROM votes WHERE voter=? AND round=?`).bind(voter, round).first();
      if (!already) {
        const n = await db.prepare(`SELECT COUNT(*) AS c FROM votes WHERE round=? AND ip=?`).bind(round, ip).first();
        if (n && n.c >= MAX_VOTERS_PER_IP) return json({ error: "Too many votes from this network today" }, 429);
      }
      const stmts = [db.prepare(`INSERT INTO votes (voter, round, cid, ip, vc, ts) VALUES (?,?,?,?,?,?)
        ON CONFLICT(voter, round) DO UPDATE SET cid=excluded.cid, vc=excluded.vc, ts=excluded.ts`).bind(voter, round, id, ip, vc, Date.now())];
      const text = cleanText(body.reason);
      if (text) stmts.push(db.prepare(`INSERT INTO reasons (voter, round, cid, text, ts) VALUES (?,?,?,?,?)
        ON CONFLICT(voter, round) DO UPDATE SET cid=excluded.cid, text=excluded.text, ts=excluded.ts`).bind(voter, round, id, text, Date.now()));
      else stmts.push(db.prepare(`DELETE FROM reasons WHERE voter=? AND round=?`).bind(voter, round));
      await db.batch(stmts);
      return json(await state(db, env, voter));
    }
    if (path === "/api/vote" && m === "DELETE") {
      const e = needVoter() || closed(); if (e) return e;
      await db.batch([
        db.prepare(`DELETE FROM votes WHERE voter=? AND round=?`).bind(voter, round),
        db.prepare(`DELETE FROM reasons WHERE voter=? AND round=?`).bind(voter, round),
      ]);
      return json(await state(db, env, voter));
    }
    if (path === "/api/guess" && m === "POST") {
      const e = needVoter() || closed(); if (e) return e;
      const id = String(body.id || "");
      if (!NAME[id]) return json({ error: "Unknown country" }, 400);
      const g = await db.prepare(`SELECT 1 FROM guesses WHERE voter=? AND round=?`).bind(voter, round).first();
      if (g) return json({ error: "Your guess is already locked for today" }, 409);
      await db.prepare(`INSERT INTO guesses (voter, round, cid) VALUES (?,?,?)`).bind(voter, round, id).run();
      return json(await state(db, env, voter));
    }
    if (path === "/api/boost" && m === "POST") {
      const e = needVoter() || closed(); if (e) return e;
      const id = String(body.id || "");
      if (!NAME[id]) return json({ error: "Unknown country" }, 400);
      const b = await db.prepare(`SELECT 1 FROM boosts WHERE voter=? AND round=?`).bind(voter, round).first();
      if (b) return json({ error: "You've used today's boost" }, 409);
      await db.prepare(`INSERT INTO boosts (voter, round, cid) VALUES (?,?,?)`).bind(voter, round, id).run();
      return json(await state(db, env, voter));
    }
    if (path === "/api/heart" && m === "POST") {
      const e = needVoter(); if (e) return e;
      const rid = parseInt(body.rid, 10);
      const r = await db.prepare(`SELECT voter FROM reasons WHERE rid=?`).bind(rid).first();
      if (!r) return json({ error: "Not found" }, 404);
      const had = await db.prepare(`SELECT 1 FROM hearts WHERE voter=? AND rid=?`).bind(voter, rid).first();
      if (had) await db.batch([
        db.prepare(`DELETE FROM hearts WHERE voter=? AND rid=?`).bind(voter, rid),
        db.prepare(`UPDATE reasons SET hearts = MAX(0, hearts - 1) WHERE rid=?`).bind(rid),
      ]);
      else await db.batch([
        db.prepare(`INSERT INTO hearts (voter, rid) VALUES (?,?)`).bind(voter, rid),
        db.prepare(`UPDATE reasons SET hearts = hearts + 1 WHERE rid=?`).bind(rid),
      ]);
      return json(await reasons(db, env, voter));
    }
    return json({ error: "Not found" }, 404);
  } catch (err) {
    return json({ error: "Server error", detail: String((err && err.message) || err) }, 500);
  }
}
