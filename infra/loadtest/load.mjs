// Lasttest für die PrintHive-API. Nur Node 24, Aufruf und Werte stehen in README.md.
// pg (für SQL-Testdaten) wird aus den Abhängigkeiten der API geladen, nichts wird nachinstalliert.
import { randomBytes } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const ALL_SCENARIOS = ['smoke', 'klasse', 'login', 'lesen', 'upload', 'spitze', 'grob'];

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: process.env.BASE_URL ?? 'http://127.0.0.1:5000' },
    origin: { type: 'string', default: process.env.ORIGIN ?? '' },
    scenarios: { type: 'string', default: ALL_SCENARIOS.join(',') },
    'klasse-s': { type: 'string', default: '60' },
    'lesen-s': { type: 'string', default: '20' },
    'upload-stages': { type: 'string', default: '1,2,5,15' },
    triangles: { type: 'string', default: '1000000' },
    'upload-dir': { type: 'string', default: process.env.UPLOAD_DIR ?? '' },
    'max-s': { type: 'string', default: '480' },
  },
});

const base = new URL(args.base);
const origin = args.origin || base.origin;
const scenarios = args.scenarios.split(',').filter(Boolean);
for (const name of scenarios) {
  if (!ALL_SCENARIOS.includes(name)) throw new Error(`Unbekanntes Szenario: ${name}`);
}

const runId = randomBytes(4).toString('hex');
const password = randomBytes(18).toString('base64url');
const agent = new http.Agent({ keepAlive: true, timeout: 4000 });
const abort = new AbortController();
let abortReason = '';

function stop(reason) {
  if (abortReason) return;
  abortReason = reason;
  console.error(`NOT-AUS: ${reason}`);
  abort.abort();
}

// ---------- Messung ----------
let current; // Messdaten des laufenden Szenarios
const recent = []; // [Zeit, unerwartet] der letzten 10 s

function record(route, ms, status, code, unexpected) {
  if (abort.signal.aborted) return;
  const now = Date.now();
  if (status !== 429) recent.push([now, unexpected]);
  if (!current) return;
  let entry = current.routes.get(route);
  if (!entry) {
    entry = { times: [], status: {}, errors: 0, limited: 0 };
    current.routes.set(route, entry);
  }
  const label = code ? `${status} ${code}` : String(status);
  entry.status[label] = (entry.status[label] ?? 0) + 1;
  // 429 ist Schutz: getrennt zählen und nicht in die Zeiten mischen
  if (status === 429) {
    entry.limited += 1;
    return;
  }
  entry.times.push(ms);
  if (unexpected) entry.errors += 1;
  if (typeof status === 'number' && status >= 500 && !(status === 503 && /^(BUSY|STORAGE_FULL)$/.test(code))) {
    current.serverErrors += 1;
  }
}

const watchdog = setInterval(() => {
  const limit = Date.now() - 10_000;
  while (recent.length && recent[0][0] < limit) recent.shift();
  const bad = recent.filter(([, unexpected]) => unexpected).length;
  if (recent.length >= 20 && bad / recent.length > 0.2) {
    stop(`${bad} von ${recent.length} Anfragen der letzten 10 s unerwartet fehlgeschlagen`);
  }
}, 500);
const deadline = setTimeout(() => stop(`Gesamtdauer über ${args['max-s']} s`), Number(args['max-s']) * 1000);

// ---------- HTTP ----------
// expect: erlaubte Statuscodes, sonst zählt die Antwort als unerwarteter Fehler
function call(method, urlPath, options = {}) {
  const { route = `${method} ${urlPath}`, user, ip, json, body, type, expect = [200, 201], timeoutMs = 30_000 } = options;
  const headers = { origin, 'x-forwarded-for': ip ?? user?.ip ?? '10.255.0.1' };
  if (user?.cookie) headers.cookie = user.cookie;
  let chunks = body ?? [];
  if (json !== undefined) {
    chunks = [Buffer.from(JSON.stringify(json))];
    headers['content-type'] = 'application/json';
  } else if (type) headers['content-type'] = type;
  if (method !== 'GET') headers['content-length'] = chunks.reduce((sum, chunk) => sum + chunk.length, 0);

  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    const done = (status, code, data, setCookie) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const ms = performance.now() - started;
      // 503 BUSY gilt nur dort als erwartet, wo 503 in expect steht
      const ok = expect.includes(status) && (status !== 503 || /^(BUSY|STORAGE_FULL)$/.test(code));
      record(route, ms, status, code, !ok && status !== 429);
      resolve({ status, code, data, setCookie, ms, ok });
    };
    if (abort.signal.aborted) return resolve({ status: 'ABORT', ok: false, ms: 0 });
    const req = http.request(
      { host: base.hostname, port: base.port, method, path: urlPath, headers, agent, signal: abort.signal },
      (res) => {
        const parts = [];
        res.on('data', (part) => parts.push(part));
        res.on('end', () => {
          let parsed;
          try {
            parsed = JSON.parse(Buffer.concat(parts).toString());
          } catch {
            parsed = undefined;
          }
          done(res.statusCode, parsed?.error?.code ?? parsed?.code ?? '', parsed?.data ?? parsed, res.headers['set-cookie']);
        });
        res.on('error', (error) => done('NETZ', error.code ?? error.name));
      }
    );
    const timer = setTimeout(() => {
      done('TIMEOUT', '');
      req.destroy();
    }, timeoutMs);
    req.on('error', (error) => done('NETZ', error.code ?? error.name));
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}

function multipart(fileName, content) {
  const boundary = `----load${randomBytes(12).toString('hex')}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    body: [Buffer.from(head), content, Buffer.from(`\r\n--${boundary}--\r\n`)],
  };
}

function upload(user, fileName, content, options = {}) {
  return call('POST', '/api/v1/orders/upload', { user, ...multipart(fileName, content), expect: [201], ...options });
}

// Torus: dicht, gerichtet, passt in den Bauraum; u * v * 2 Dreiecke
function torusStl(triangles) {
  const v = Math.max(3, Math.round(Math.sqrt(triangles / 4)));
  const u = Math.max(3, Math.round(triangles / 2 / v));
  const count = u * v * 2;
  const data = Buffer.alloc(84 + 50 * count);
  data.writeUInt32LE(count, 80);
  const point = (i, j) => {
    const a = ((i % u) / u) * 2 * Math.PI;
    const b = ((j % v) / v) * 2 * Math.PI;
    const r = 70 + 30 * Math.cos(b);
    return [r * Math.cos(a), r * Math.sin(a), 30 * Math.sin(b)];
  };
  let offset = 84;
  const triangle = (...points) => {
    offset += 12; // Normale bleibt 0
    for (const p of points) for (const value of p) offset = data.writeFloatLE(value, offset);
    offset += 2;
  };
  for (let i = 0; i < u; i += 1) {
    for (let j = 0; j < v; j += 1) {
      const a = point(i, j);
      const b = point(i + 1, j);
      const c = point(i + 1, j + 1);
      const d = point(i, j + 1);
      triangle(a, b, c);
      triangle(a, c, d);
    }
  }
  return data;
}

const smallStl = torusStl(2000);

// ---------- Benutzer ----------
const users = new Map();
let ipCounter = 0;
const nextIp = () => {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};
const cookieOf = (setCookie) => (setCookie ?? []).map((entry) => entry.split(';')[0]).join('; ');

async function getUser(index) {
  const known = users.get(index);
  if (known) return known;
  const user = { email: `load-${runId}-${index}@example.com`, ip: nextIp(), cookie: '' };
  const res = await call('POST', '/api/v1/auth/sign-up/email', {
    user,
    json: { email: user.email, password, name: `Last ${index}` },
  });
  if (!res.ok) throw new Error(`Registrieren fehlgeschlagen: ${res.status} ${res.code}`);
  user.cookie = cookieOf(res.setCookie);
  users.set(index, user);
  return user;
}

async function getUsers(count) {
  const list = [];
  for (let i = 0; i < count; i += 5) {
    const batch = Array.from({ length: Math.min(5, count - i) }, (_, j) => getUser(i + j));
    list.push(...(await Promise.all(batch)));
  }
  return list;
}

async function signIn(user, ip = user.ip) {
  const res = await call('POST', '/api/v1/auth/sign-in/email', {
    ip,
    json: { email: user.email, password },
    timeoutMs: 60_000,
  });
  if (res.ok) user.cookie = cookieOf(res.setCookie);
  return res;
}

// Ein ganzer Durchlauf: anmelden, hochladen, Liste, Detail, absenden
async function flow(user, pause) {
  const steps = [];
  steps.push(await signIn(user));
  await pause();
  steps.push(await call('GET', '/api/v1/orders', { user }));
  await pause();
  const created = await upload(user, 'klein.stl', smallStl);
  steps.push(created);
  if (created.status !== 201) return steps;
  await pause();
  steps.push(await call('GET', `/api/v1/orders/${created.data.id}`, { user, route: 'GET /api/v1/orders/:id' }));
  await pause();
  steps.push(
    await call('POST', `/api/v1/orders/${created.data.id}/submit`, {
      user,
      route: 'POST /api/v1/orders/:id/submit',
      json: { material: 'PLA', quantity: 1 },
    })
  );
  return steps;
}

const noPause = async () => {};
const health = () => call('GET', '/api/v1/health', { timeoutMs: 10_000 });

async function removeStored() {
  const dir = args['upload-dir'];
  if (!dir) return;
  for (const name of await readdir(dir)) {
    if (/^[0-9a-f-]{36}\.(stl|obj)$/.test(name)) await rm(path.join(dir, name), { force: true });
  }
}

// ---------- SQL ----------
async function withDb(work) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL fehlt (für die Testdaten per SQL).');
  const from = process.env.PG_FROM ?? new URL('../../apps/api/package.json', import.meta.url);
  const { Client } = createRequire(from)('pg');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// 10.000 Aufträge, verteilt auf die Kunden; keine Entwürfe, damit der Betreiber alle sieht
async function seedOrders(customers, operator) {
  return withDb(async (db) => {
    await db.query("update users set role = 'operator' where email = $1", [operator.email]);
    await db.query(
      `with owners as (select id, row_number() over (order by id) - 1 as n from users where email = any($1)),
       added as (
         insert into orders (user_id, file_name, file_size_bytes, file_key, material, status, created_at)
         select o.id, 'seed-' || g || '.stl', 100084, gen_random_uuid() || '.stl', 'PLA',
                (array['SUBMITTED','PRINTING','DONE','REJECTED'])[1 + g % 4]::order_status,
                now() - g * interval '1 minute'
         from generate_series(1, 10000) g join owners o on o.n = g % $2
         returning id, status, user_id, created_at),
       history as (
         insert into order_status_history (order_id, status, changed_by, created_at)
         select id, status, user_id, created_at from added)
       insert into mesh_results (order_id, check_status, is_watertight, fits_build_volume,
                                 triangle_count, vertex_count, volume_cm3, bbox, checked_at)
       select id, 'PASSED', true, true, 2000, 1000, 12.5, '{"x":20,"y":20,"z":20}', created_at from added`,
      [customers.map((user) => user.email), customers.length]
    );
    await db.query('analyze');
  });
}

// ---------- Szenarien: liefern { passed, notes } ----------
const run = {
  async smoke() {
    const steps = await flow(await getUser(0), noPause);
    const healthy = await health();
    const passed = healthy.ok && steps.length === 5 && steps.every((step) => step.ok);
    return { passed, notes: {} };
  },

  async klasse() {
    const list = await getUsers(30);
    const end = Date.now() + Number(args['klasse-s']) * 1000;
    let flows = 0;
    const pause = () => sleep(300 + Math.random() * 700, undefined, { signal: abort.signal }).catch(() => {});
    await Promise.all(
      list.map(async (user) => {
        while (Date.now() < end && !abort.signal.aborted) {
          await pause();
          await flow(user, pause);
          flows += 1;
        }
      })
    );
    return { passed: true, notes: { durchlaeufe: flows } };
  },

  async login() {
    const list = await getUsers(30);
    const healthTimes = [];
    let running = true;
    const probe = (async () => {
      while (running && !abort.signal.aborted) {
        healthTimes.push((await health()).ms);
        await sleep(100);
      }
    })();
    const started = performance.now();
    const results = await Promise.all(Array.from({ length: 100 }, (_, i) => signIn(list[i % list.length], nextIp())));
    const seconds = (performance.now() - started) / 1000;
    running = false;
    await probe;
    return {
      passed: results.every((res) => res.ok || res.status === 429),
      notes: { dauerS: round(seconds), healthP95Ms: percentile(healthTimes, 95), healthMaxMs: percentile(healthTimes, 100) },
    };
  },

  async lesen() {
    const customers = await getUsers(30);
    const operator = await getUser(900);
    await seedOrders(customers, operator);
    for (const user of customers) {
      const res = await call('GET', '/api/v1/orders', { user });
      user.orders = res.ok ? res.data.map((order) => order.id) : [];
      if (!user.orders.length) throw new Error('Keine Testaufträge sichtbar.');
    }
    const notes = {};
    let passed = true;
    for (const readers of [50, 100, 200]) {
      const times = [];
      const end = Date.now() + Number(args['lesen-s']) * 1000;
      await Promise.all(
        Array.from({ length: readers }, async (_, i) => {
          const user = customers[i % customers.length];
          for (let step = i; Date.now() < end && !abort.signal.aborted; step += 1) {
            let res;
            if (step % 3 === 0) {
              res = await call('GET', '/api/v1/orders', { user, route: `Liste @${readers}` });
            } else if (step % 3 === 1) {
              const id = user.orders[step % user.orders.length];
              res = await call('GET', `/api/v1/orders/${id}`, { user, route: `Detail @${readers}` });
            } else {
              const page = 1 + (step % 100);
              res = await call('GET', `/api/v1/operator/orders?page=${page}`, { user: operator, route: `Betreiber @${readers}` });
            }
            times.push(res.ms);
          }
        })
      );
      notes[`p95Ms@${readers}`] = percentile(times, 95);
      if (readers === 100 && !(percentile(times, 95) < 500)) passed = false;
      if (abort.signal.aborted) break;
    }
    return { passed, notes };
  },

  async upload() {
    const stl = torusStl(Number(args.triangles));
    const list = await getUsers(23);
    const notes = { dateiMB: round(stl.length / 1e6) };
    let passed = true;
    let next = 0;
    for (const parallel of args['upload-stages'].split(',').map(Number)) {
      if (abort.signal.aborted) break;
      await removeStored();
      const results = await Promise.all(
        Array.from({ length: parallel }, () =>
          upload(list[next++ % list.length], 'gross.stl', stl, {
            route: `Upload x${parallel}`,
            expect: [201, 503],
            timeoutMs: 180_000,
          })
        )
      );
      const ok = results.filter((res) => res.status === 201);
      const busy = results.filter((res) => res.status === 503 && res.ok).length;
      notes[`x${parallel}`] = { ok: ok.length, busy, maxS: round(Math.max(0, ...ok.map((res) => res.ms)) / 1000) };
      if (results.some((res) => !res.ok)) passed = false;
      if (ok.some((res) => res.data.analysis?.checkStatus !== 'PASSED')) passed = false;
      // /Q10/: ohne Konkurrenz höchstens 10 s
      if (parallel === 1 && !(ok.length === 1 && ok[0].ms <= 10_000)) passed = false;
    }
    await removeStored();
    return { passed, notes };
  },

  async spitze() {
    const list = await getUsers(30);
    const started = performance.now();
    await Promise.all(
      Array.from({ length: 300 }, (_, i) => {
        const user = list[i % list.length];
        if (i % 3 === 0) return health();
        return call('GET', i % 3 === 1 ? '/api/v1/orders' : '/api/v1/me', { user });
      })
    );
    const burstEnd = performance.now();
    let recovered = false;
    while (!recovered && performance.now() - burstEnd < 5000 && !abort.signal.aborted) {
      const res = await health();
      recovered = res.ok && res.ms < 500;
      if (!recovered) await sleep(200);
    }
    return {
      passed: recovered,
      notes: { wellenS: round((burstEnd - started) / 1000), healthNormalNachMs: Math.round(performance.now() - burstEnd) },
    };
  },

  async grob() {
    const list = await getUsers(10);
    const end = Date.now() + 10_000;
    const slow = new Set();
    let aborted = 0;

    // Langsame Clients: Kopf senden, Körper tröpfchenweise, am Ende abbrechen
    for (let i = 0; i < 20; i += 1) {
      const req = http.request({
        host: base.hostname, port: base.port, method: 'POST', path: '/api/v1/auth/sign-in/email', agent: false,
        headers: { origin, 'x-forwarded-for': nextIp(), 'content-type': 'application/json', 'content-length': 1000 },
      });
      req.on('error', () => {});
      req.write('{');
      const drip = setInterval(() => req.write(' '), 1000);
      slow.add(() => {
        clearInterval(drip);
        req.destroy();
      });
    }

    const abortedUpload = (user) =>
      new Promise((resolve) => {
        const part = multipart('abbruch.stl', Buffer.alloc(5 * 1024 * 1024));
        const req = http.request({
          host: base.hostname, port: base.port, method: 'POST', path: '/api/v1/orders/upload', agent: false,
          headers: {
            origin, cookie: user.cookie, 'x-forwarded-for': user.ip, 'content-type': part.type,
            'content-length': part.body.reduce((sum, chunk) => sum + chunk.length, 0),
          },
        });
        req.on('error', () => {});
        req.on('close', resolve);
        req.write(part.body[0]);
        req.write(part.body[1].subarray(0, 2 * 1024 * 1024));
        setTimeout(() => {
          aborted += 1;
          req.destroy();
        }, 100);
      });

    const truncated = smallStl.subarray(0, smallStl.length - 37);
    const broken = [
      (user) => upload(user, 'muell.stl', randomBytes(4096), { route: 'kaputt: Zufall', expect: [422] }),
      (user) => upload(user, 'kurz.stl', truncated, { route: 'kaputt: abgeschnitten', expect: [422] }),
      (user) => upload(user, 'leer.stl', Buffer.alloc(0), { route: 'kaputt: leer', expect: [422] }),
      (user) => upload(user, 'text.txt', Buffer.from('x'), { route: 'kaputt: Endung', expect: [415] }),
      (user) => call('POST', `/api/v1/orders/kein-uuid/submit`, { user, route: 'kaputt: Id', json: { material: 'PLA', quantity: 1 }, expect: [404] }),
      (user) => call('POST', '/api/v1/orders/x/submit', { user, route: 'kaputt: JSON', body: [Buffer.from('{nein')], type: 'application/json', expect: [400] }),
    ];
    await Promise.all(
      list.map(async (user, i) => {
        // Höchstens 24 Uploads je Benutzer, sonst greift das Limit (30 je Stunde)
        for (let step = 0; step < 24 && Date.now() < end && !abort.signal.aborted; step += 1) {
          if ((step + i) % 4 === 0) await abortedUpload(user);
          else await broken[(step + i) % broken.length](user);
          await call('GET', '/api/v1/orders', { user });
          await sleep(200);
        }
      })
    );
    await sleep(Math.max(0, end - Date.now()));
    for (const close of slow) close();
    await sleep(3000);

    const leftover = args['upload-dir']
      ? (await readdir(path.join(args['upload-dir'], 'tmp')).catch(() => [])).length
      : 'nicht geprüft';
    const after = await flow(list[0], noPause);
    return {
      passed: (leftover === 0 || leftover === 'nicht geprüft') && after.length === 5 && after.every((res) => res.ok),
      notes: { abgebrochen: aborted, langsameClients: slow.size, tempDateien: leftover },
    };
  },
};

// ---------- Ausgabe ----------
function round(value) {
  return Math.round(value * 10) / 10;
}

function percentile(times, p) {
  if (!times.length) return null;
  const sorted = [...times].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]);
}

function report(name, data, result, seconds) {
  const routes = [...data.routes].map(([route, entry]) => ({
    route,
    n: entry.times.length,
    rps: round(entry.times.length / seconds),
    p50: percentile(entry.times, 50),
    p95: percentile(entry.times, 95),
    p99: percentile(entry.times, 99),
    max: percentile(entry.times, 100),
    fehler: entry.errors,
    limit429: entry.limited,
    status: entry.status,
  }));
  console.log(`\n== ${name}: ${result.passed ? 'BESTANDEN' : 'NICHT BESTANDEN'} (${round(seconds)} s) ${JSON.stringify(result.notes)}`);
  console.table(
    Object.fromEntries(routes.map(({ route, status, ...row }) => [route, { ...row, status: JSON.stringify(status) }]))
  );
  console.log(`JSON ${JSON.stringify({ scenario: name, passed: result.passed, seconds: round(seconds), serverErrors: data.serverErrors, ...result.notes, routes })}`);
}

let failed = 0;
console.log(`Lasttest ${runId} gegen ${base.origin}: ${scenarios.join(', ')}`);
for (const name of scenarios) {
  if (abort.signal.aborted) break;
  current = { routes: new Map(), serverErrors: 0 };
  const started = performance.now();
  let result;
  try {
    result = await run[name]();
  } catch (error) {
    result = { passed: false, notes: { abbruch: error.message } };
  }
  // Keine 5xx außer 503 BUSY/STORAGE_FULL; jeder andere unerwartete Fehler zählt nur beim Gesamtlauf mit
  const unexpected = [...current.routes.values()].reduce((sum, entry) => sum + entry.errors, 0);
  if (current.serverErrors > 0 || unexpected > 0 || abort.signal.aborted) result.passed = false;
  report(name, current, result, (performance.now() - started) / 1000);
  if (!result.passed) failed += 1;
  if (name === 'smoke' && !result.passed) {
    console.error('Smoke fehlgeschlagen, Abbruch.');
    break;
  }
}

clearInterval(watchdog);
clearTimeout(deadline);
agent.destroy();
console.log(`\nErgebnis: ${abortReason ? `NOT-AUS (${abortReason})` : failed ? `${failed} Szenario(s) nicht bestanden` : 'alles bestanden'}`);
process.exitCode = abortReason ? 2 : failed ? 1 : 0;
