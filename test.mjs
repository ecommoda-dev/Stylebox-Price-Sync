// EcomModa — Stylebox Price Sync · اختبارات مسار الويبهوك + طابور الإعادة + الشاملة
// skills: worker-builder v4.2.0 · woocommerce-sync-helper v2.2.0 · shopify-webhook-helper v1.0.0 — 07-12-2026 (v1.6.0)
//
// التشغيل:  node test.mjs        (بلا أي تنصيب — مفيش dependencies خالص، من جذر الريبو)
//
// ══════════════════════════════════════════════════════
// ليه الملف ده موجود
// ══════════════════════════════════════════════════════
// أعطال الأداة دي **صامتة**: شوبيفاي بتبعت، والـ Worker بيرد 200 قبل ما يشتغل، والواجهة سجل تاريخي. مفيش
// طريقة تجرّب تعديل بالإيد من غير ما تغيّر سعر حقيقي على المتجر. الاختبارات دي بتشغّل `fetch` بتاع
// الـ Worker الحقيقي جوّه Node بـ D1 وشبكة مزيّفين، فكل حارس بيتأكد في أجزاء من الثانية.
// (نفس فكرة test.mjs في Stylebox-Stock-Sync — ريبو واحد لكل أداة، فالملف نسخة مستقلة مش مشتركة.)
//
// 🔴 **حدود التغطية — اقرا ده قبل ما تثق فيها أكتر من اللازم:**
//   • الـ D1 المزيّف بيعيد تنفيذ منطق الحجز الذرّي وشرط الطابور بنفسه، فأي تعديل في نص الـ SQL بتاع
//     `INSERT .. ON CONFLICT .. WHERE` **مش هيتمسك هنا**. الذرّية الحقيقية بتتأكد في D1 بس.
//   • مفيش أي نداء شبكة حقيقي: لا شوبيفاي ولا ووردبريس ولا HMAC من سيرفر شوبيفاي الفعلي. الاختبارات بتقول
//     إن **المنطق** صح، مش إن الاشتراك شغّال. إثبات إن الويبهوك واصل فعلًا لسه هو صفوف D1.
//
// ⚠️ بننسخ index.js لملف .mjs مؤقّت بدل ما نستورده على طول: الريبو مافيهوش package.json بقصد (إضافة واحد
//    كانت ممكن تغيّر سلوك Workers Builds)، فالنسخة المؤقتة هي الحل الآمن.

import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'price-sync-test-'));
const workerPath = join(tmp, 'worker.mjs');
writeFileSync(workerPath, readFileSync(new URL('./index.js', import.meta.url)));
const worker = (await import(pathToFileURL(workerPath).href)).default;
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

// ══════════════════════════════════════════════════════
// §HARNESS — D1 مزيّف
// ══════════════════════════════════════════════════════
function makeDB() {
  const logs = [];
  const state = new Map();   // variant_id -> { last_triggered_at, reg, sale }
  const retry = new Map();   // variant_id -> صف stylebox_price_sync_retry
  const hooks = { failRetryInsert: false };

  return {
    logs, state, retry, hooks,
    prepare(sql) {
      let binds = [];
      const api = {
        bind(...b) { binds = b; return api; },

        async run() {
          if (/INSERT INTO logs/.test(sql)) {
            logs.push({
              timestamp: binds[0], tool: binds[1], type: binds[2], sku: binds[6],
              valueBefore: binds[9], valueAfter: binds[10], notes: binds[11],
              extra: binds[12] ? JSON.parse(binds[12]) : null,
            });
            return { meta: { changes: 1 } };
          }
          // حجز الترتيب: (variant_id, last_triggered_at, updated_at) — شرط الـ SQL: NULL أو أحدث
          if (/INSERT INTO stylebox_price_sync_state\s*\(variant_id, last_triggered_at/.test(sql)) {
            const [id, trig] = binds;
            const cur = state.get(id);
            if (!cur) { state.set(id, { last_triggered_at: trig }); return { meta: { changes: 1 } }; }
            if (cur.last_triggered_at == null || trig > cur.last_triggered_at) { cur.last_triggered_at = trig; return { meta: { changes: 1 } }; }
            return { meta: { changes: 0 } };
          }
          // الكاش: upsert لآخر سعر اتزامن
          if (/INSERT INTO stylebox_price_sync_state\s*\(variant_id, last_synced_regular_price/.test(sql)) {
            const [id, reg, sale] = binds;
            const cur = state.get(id) || {};
            state.set(id, { ...cur, last_synced_regular_price: reg, last_synced_sale_price: sale });
            return { meta: { changes: 1 } };
          }
          if (/UPDATE stylebox_price_sync_state SET last_triggered_at = NULL/.test(sql)) {
            const cur = state.get(binds[1]); if (cur) cur.last_triggered_at = null;
            return { meta: { changes: 1 } };
          }
          if (/UPDATE stylebox_price_sync_state SET last_triggered_at = \?/.test(sql)) {
            const cur = state.get(binds[2]); if (cur) cur.last_triggered_at = binds[0];
            return { meta: { changes: 1 } };
          }
          if (/CREATE TABLE IF NOT EXISTS stylebox_price_sync_retry/.test(sql)) return { meta: { changes: 0 } };
          if (/INSERT INTO stylebox_price_sync_retry/.test(sql)) {
            if (hooks.failRetryInsert) throw new Error('D1 retry insert failed (مقصود)');
            const [variant_id, variation_id, sku, regular_price, sale_price, triggered_at, claimed, first_queued_at, last_error, source, updated_at] = binds;
            const cur = retry.get(variant_id);
            if (cur && !(triggered_at >= cur.triggered_at)) return { meta: { changes: 0 } };   // نفس شرط الـ SQL
            retry.set(variant_id, { variant_id, variation_id, sku, regular_price, sale_price, triggered_at, claimed, attempts: 0, first_queued_at, last_error, source, updated_at });
            return { meta: { changes: 1 } };
          }
          if (/UPDATE stylebox_price_sync_retry/.test(sql)) {
            const [last_error, updated_at, id, trig] = binds;
            const cur = retry.get(id);
            if (cur && cur.triggered_at === trig) { cur.attempts += 1; cur.last_error = last_error; cur.updated_at = updated_at; return { meta: { changes: 1 } }; }
            return { meta: { changes: 0 } };
          }
          if (/DELETE FROM stylebox_price_sync_retry/.test(sql)) {
            const [id, trig] = binds;
            const cur = retry.get(id);
            if (cur && cur.triggered_at === trig) { retry.delete(id); return { meta: { changes: 1 } }; }
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: 0 } };
        },

        async first() {
          if (/FROM stylebox_price_sync_retry WHERE variant_id/.test(sql)) return retry.get(binds[0]) || null;
          if (/COUNT\(\*\) AS n, MIN\(first_queued_at\)/.test(sql)) {
            const rows = [...retry.values()];
            return { n: rows.length, oldest: rows.map(r => r.first_queued_at).sort()[0] || null };
          }
          if (/SELECT last_triggered_at FROM stylebox_price_sync_state/.test(sql)) return state.get(binds[0]) || null;
          if (/SELECT last_synced_regular_price/.test(sql)) {
            const cur = state.get(binds[0]);
            return cur && cur.last_synced_regular_price !== undefined ? cur : null;
          }
          if (/SELECT COUNT\(\*\) AS n FROM/.test(sql)) return { n: 0 };
          return null;
        },

        async all() {
          if (/SELECT \* FROM stylebox_price_sync_retry/.test(sql)) {
            const rows = [...retry.values()].sort((a, b) => a.first_queued_at.localeCompare(b.first_queued_at)).slice(0, binds[0]);
            return { results: rows.map(r => ({ ...r })) };
          }
          if (/FROM stylebox_price_sync_retry ORDER BY first_queued_at ASC LIMIT/.test(sql)) {
            const rows = [...retry.values()].sort((a, b) => a.first_queued_at.localeCompare(b.first_queued_at)).slice(0, binds[0]);
            return { results: rows.map(r => ({ ...r })) };
          }
          return { results: [] };
        },
      };
      return api;
    },
  };
}

const ENV = {
  DB: null,
  WORKER_SECRET: 'worker-secret',
  CLIENT_ID: 'client-id',
  CLIENT_SECRET: 'app-secret',
  SYNC_SECRET: 'wp-secret',
  SHOP_DOMAIN: 'shop.myshopify.com',
  WP_BASE_URL: 'https://stylebox.online',
  PRICE_DIFFERENCE: '100',
};

async function sign(secret, body) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

// ── شبكة مزيّفة ──
let net = {};
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/admin/oauth/access_token')) {
    net.oauthCalls = (net.oauthCalls || 0) + 1;
    return new Response(JSON.stringify({ access_token: 'tok' + net.oauthCalls, expires_in: 3600 }), { status: 200 });
  }
  if (u.includes('/graphql.json')) { net.gqlCalls = (net.gqlCalls || 0) + 1; net.lastToken = opts.headers?.['X-Shopify-Access-Token']; return net.gql(opts); }
  if (u.includes('/variation-prices')) {
    net.wpBatchCalls = (net.wpBatchCalls || 0) + 1;
    net.wpBatchBody = JSON.parse(opts.body);
    net.wpBatchOpts = opts;
    return net.wpBatch(net.wpBatchBody);
  }
  throw new Error('نداء شبكة غير متوقّع: ' + u);
};

// السيرفر المزيّف لـ endpoint الدفعات: items فاضية = probe بتاع diag (400)، غير كده كل item بيتكتب
const batchOk = (body, row = {}) => body.items.length === 0
  ? new Response(JSON.stringify({ code: 'ec_bad_request' }), { status: 400 })
  : new Response(JSON.stringify({ success: true, results: body.items.map((it, index) => ({
      index, variation_id: it.variation_id, status: 'updated', old_regular_price: '1000', old_sale_price: '', ...row })) }), { status: 200 });
const status = (code, body = '') => () => new Response(body, { status: code });
const healthyNet = () => ({ gql: () => { throw new Error('GraphQL غير متوقّع'); }, wpBatch: (b) => batchOk(b) });

let pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };

const variantPayload = (n = 1, price = '900.00') => ({
  variants: Array.from({ length: n }, (_, i) => ({
    admin_graphql_api_id: `gid://shopify/ProductVariant/${1000 + i}`,
    sku: `SKU / ${i}`, price, compare_at_price: null,
    metafields: [{ namespace: 'custom', key: 'wordpress_variation_id', value: String(5000 + i) }],
  })),
});

let evSeq = 0;
async function post(body, { secret = 'app-secret', headers = {}, badSig = false, db = null } = {}) {
  pending = [];
  const raw = JSON.stringify(body);
  const h = {
    'X-Shopify-Hmac-Sha256': badSig ? 'not-a-real-signature' : await sign(secret, raw),
    'X-Shopify-Topic': 'products/update',
    'X-Shopify-Webhook-Id': 'wh-1',
    'X-Shopify-Event-Id': 'ev-' + (++evSeq),
    'X-Shopify-Triggered-At': '2026-12-07T10:00:00.000001Z',
    ...headers,
  };
  ENV.DB = db || makeDB();
  const res = await worker.fetch(new Request('https://worker.dev/webhook', { method: 'POST', headers: h, body: raw }), ENV, ctx);
  await Promise.all(pending);
  return { status: res.status, logs: ENV.DB.logs, state: ENV.DB.state, db: ENV.DB };
}

async function runCron(db, env = {}) {
  pending = [];
  await worker.scheduled({}, { ...ENV, ...env, DB: db }, ctx);
  await Promise.all(pending);
}

// ══════════════════════════════════════════════════════
// §RUNNER
// ══════════════════════════════════════════════════════
let failures = 0;
const suite = (name) => console.log(`\n── ${name} ──`);
function check(label, passed, detail = '') {
  if (!passed) failures++;
  console.log(`  ${passed ? 'PASS' : 'FAIL'}  ${label}${passed ? '' : `\n        ${detail}`}`);
}
const types = (db) => db.logs.map(l => l.type);

// ══════════════════════════════════════════════════════
// §TESTS
// ══════════════════════════════════════════════════════
suite('١. المسار السليم — سعر + PRICE_DIFFERENCE + نداء دفعات واحد');
{
  net = healthyNet();
  const r = await post(variantPayload(1, '900.00'));
  check('بيرد 200', r.status === 200, `رد بـ ${r.status}`);
  check('بيسجّل synced', r.logs[0]?.type === 'synced' && r.logs[0]?.extra?.result === 'success', JSON.stringify(r.logs));
  check('السعر = سعر شوبيفاي + ١٠٠', net.wpBatchBody?.items?.[0]?.regular_price === '1000.00', JSON.stringify(net.wpBatchBody));
  check('نداء واحد بس لووردبريس', net.wpBatchCalls === 1, String(net.wpBatchCalls));
  check('الـ triple-check مبعوت للسيرفر (SKU + GTIN = variant id)', net.wpBatchBody?.items?.[0]?.expected_sku === 'SKU / 0' && net.wpBatchBody?.items?.[0]?.expected_gtin === '1000', JSON.stringify(net.wpBatchBody));
  check('الكاش اتحدّث', r.state.get('1000')?.last_synced_regular_price === '1000.00', JSON.stringify([...r.state]));
}

suite('٢. التوقيع');
{
  net = healthyNet();
  const r = await post(variantPayload(), { badSig: true });
  check('توقيع مزوّر ⇒ 401 + hmac_failed ومفيش مزامنة', r.status === 401 && r.logs[0]?.type === 'hmac_failed' && !net.wpBatchCalls, JSON.stringify(r.logs));
}

suite('٣. الحراس: not_linked · ordering · no-change');
{
  net = healthyNet();
  const p = variantPayload(1); p.variants[0].metafields = [];
  const r = await post(p);
  check('بلا metafield ⇒ not_linked_yet ومفيش نداء', r.logs[0]?.type === 'not_linked_yet' && !net.wpBatchCalls, JSON.stringify(r.logs));

  net = healthyNet();
  const db = makeDB();
  await post(variantPayload(1), { db, headers: { 'X-Shopify-Triggered-At': '2026-12-07T10:00:00.000001Z' } });
  net.wpBatchCalls = 0;
  const r2 = await post(variantPayload(1), { db, headers: { 'X-Shopify-Triggered-At': '2026-12-07T09:00:00.000001Z' } });
  check('حدث أقدم ⇒ stale_event_skipped ومفيش نداء', r2.logs.at(-1)?.type === 'stale_event_skipped' && !net.wpBatchCalls, JSON.stringify(types(db)));
  const r3 = await post(variantPayload(1), { db, headers: { 'X-Shopify-Triggered-At': '2026-12-07T11:00:00.000001Z' } });
  check('نفس السعر تاني ⇒ no_price_change_skipped من الكاش ومفيش نداء', r3.logs.at(-1)?.type === 'no_price_change_skipped' && !net.wpBatchCalls, JSON.stringify(types(db)));
}

suite('٤. 429 بجسم فاضي في الويبهوك ⇒ طابور مش ضياع (v1.6.0)');
{
  net = healthyNet(); net.wpBatch = status(429);
  const db = makeDB();
  await post(variantPayload(1), { db });
  const q = db.retry.get('1000');
  check('الحدث اتحفظ في الطابور بالسعر النهائي', q && q.regular_price === '1000.00' && q.variation_id === '5000' && q.claimed === 1, JSON.stringify(q));
  check('صف rate_limited بـ queued=true', db.logs.at(-1)?.type === 'rate_limited' && db.logs.at(-1)?.extra?.queued === true, JSON.stringify(db.logs));
  check('الحجز فضل (مش اترجّع)', db.state.get('1000')?.last_triggered_at === '2026-12-07T10:00:00.000001Z', JSON.stringify([...db.state]));
  check('مفيش synced ولا unexpected_error', !types(db).includes('synced') && !types(db).includes('unexpected_error'));
  check('نداء واحد بس (ممنوع retry جوّه waitUntil)', net.wpBatchCalls === 1, String(net.wpBatchCalls));

  // 429 بجسم JSON = خطأ عادي مش طابور
  net = healthyNet(); net.wpBatch = status(429, '{"code":"x"}');
  const db2 = makeDB();
  await post(variantPayload(1), { db: db2 });
  check('429 بجسم JSON ⇒ unexpected_error ومفيش طابور', types(db2).includes('unexpected_error') && db2.retry.size === 0, JSON.stringify(types(db2)));
}

suite('٥. حادث 525 — الموقع واقع ⇒ طابور · timeout · شبكة');
{
  for (const code of [502, 503, 504, 520, 521, 522, 523, 524, 525, 526]) {
    net = healthyNet(); net.wpBatch = status(code, '<html>cf</html>');
    const db = makeDB();
    await post(variantPayload(1), { db });
    if (!(db.retry.size === 1 && db.logs.at(-1)?.type === 'wp_unavailable_queued' && db.logs.at(-1)?.extra?.httpStatus === code && !types(db).includes('unexpected_error'))) {
      check(`${code} ⇒ wp_unavailable_queued + طابور`, false, JSON.stringify(db.logs));
    }
  }
  check('كل أكواد 502/503/504/520–526 ⇒ طابور مش unexpected_error', true);

  net = healthyNet(); net.wpBatch = () => { throw new TypeError('fetch failed'); };
  const dbN = makeDB();
  await post(variantPayload(1), { db: dbN });
  check('فشل شبكة ⇒ wp_unavailable_queued (httpStatus=null) + طابور', dbN.retry.size === 1 && dbN.logs.at(-1)?.type === 'wp_unavailable_queued' && dbN.logs.at(-1)?.extra?.httpStatus === null, JSON.stringify(dbN.logs));

  net = healthyNet(); net.wpBatch = () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; };
  const dbT = makeDB();
  await post(variantPayload(1), { db: dbT });
  check('timeout ⇒ طابور', dbT.retry.size === 1 && dbT.logs.at(-1)?.type === 'wp_unavailable_queued', JSON.stringify(dbT.logs));

  net = healthyNet();
  await post(variantPayload(1));
  check('نداء ووردبريس فيه AbortSignal (timeout) — مش ممكن يعلّق للأبد', net.wpBatchOpts?.signal instanceof AbortSignal, String(net.wpBatchOpts?.signal));

  // ما اتغيّرش: 500/401/404 وردّ مش JSON = خطأ حقيقي مش عابر
  for (const [code, body] of [[500, '{"code":"e"}'], [401, '{"code":"rest_forbidden"}'], [404, '{"code":"rest_no_route"}']]) {
    net = healthyNet(); net.wpBatch = status(code, body);
    const db = makeDB();
    await post(variantPayload(1), { db });
    check(`${code} ⇒ unexpected_error من غير طابور والحجز اترجّع`, types(db).includes('unexpected_error') && db.retry.size === 0 && db.state.get('1000')?.last_triggered_at == null, JSON.stringify({ t: types(db), s: [...db.state] }));
  }
  net = healthyNet(); net.wpBatch = () => new Response('not json', { status: 200 });
  const dbJ = makeDB();
  await post(variantPayload(1), { db: dbJ });
  check('رد 200 مش JSON ⇒ unexpected_error مش طابور', types(dbJ).includes('unexpected_error') && dbJ.retry.size === 0, JSON.stringify(types(dbJ)));
}

suite('٦. منتج بأكتر من variant + عطل الموقع ⇒ كلهم في الطابور ودفعة واحدة بس');
{
  net = healthyNet(); net.wpBatch = status(525);
  const db = makeDB();
  await post(variantPayload(25), { db });
  check('٢٥ variant ⇒ ٢٥ صف في الطابور', db.retry.size === 25, String(db.retry.size));
  check('circuit breaker: نداء واحد بس (مش ٢)', net.wpBatchCalls === 1, String(net.wpBatchCalls));
  check('صف wp_unavailable_queued لكل variant', db.logs.filter(l => l.type === 'wp_unavailable_queued').length === 25, String(db.logs.length));
}

suite('٧. فشل حفظ الطابور نفسه ⇒ رجوع للسلوك القديم (فشل واضح + إرجاع الحجز)');
{
  net = healthyNet(); net.wpBatch = status(429);
  const db = makeDB(); db.hooks.failRetryInsert = true;
  await post(variantPayload(1), { db });
  check('wp_update_failed بيذكر فشل الطابور', db.logs.at(-1)?.type === 'wp_update_failed' && /طابور/.test(db.logs.at(-1)?.notes || ''), JSON.stringify(db.logs.at(-1)));
  check('الحجز اترجّع', db.state.get('1000')?.last_triggered_at == null, JSON.stringify([...db.state]));
}

suite('٨. الـ Cron يفرّغ الطابور');
{
  // أ) طابور فاضي ⇒ صفر نداء
  net = healthyNet();
  const dbE = makeDB();
  await runCron(dbE);
  check('طابور فاضي ⇒ صفر نداء ووردبريس وصفر صفوف', !net.wpBatchCalls && dbE.logs.length === 0, `calls=${net.wpBatchCalls}`);

  // ب) 429 ثم نجاح في الـ Cron
  net = healthyNet(); net.wpBatch = status(429);
  const db = makeDB();
  await post(variantPayload(2), { db });
  const before = db.logs.length;
  net = healthyNet();
  await runCron(db);
  const synced = db.logs.filter(l => l.type === 'synced');
  check('الـ Cron بعت الاتنين بنداء واحد', net.wpBatchCalls === 1 && net.wpBatchBody.items.length === 2, JSON.stringify(net.wpBatchBody));
  check('synced بـ origin=retry_queue والطابور فاضي', synced.length === 2 && synced.every(l => l.extra?.origin === 'retry_queue') && db.retry.size === 0, JSON.stringify(db.logs.slice(before)));
  check('الكاش اتحدّث بعد الإعادة', db.state.get('1000')?.last_synced_regular_price === '1000.00');

  // ج) الموقع لسه واقع ⇒ الصف يفضل attempts+1 ومن غير صف سجل جديد
  net = healthyNet(); net.wpBatch = status(525);
  const dbS = makeDB();
  await post(variantPayload(1), { db: dbS });
  const n0 = dbS.logs.length;
  await runCron(dbS);
  await runCron(dbS);
  check('لسه واقع ⇒ attempts=2 والصف فضل', dbS.retry.get('1000')?.attempts === 2, JSON.stringify(dbS.retry.get('1000')));
  check('ومفيش صفوف سجل جديدة كل دورة', dbS.logs.length === n0, `${dbS.logs.length - n0} صف زيادة`);

  // د) حدث أحدث اتعالج بعده ⇒ stale ومفيش كتابة
  net = healthyNet(); net.wpBatch = status(429);
  const dbT = makeDB();
  await post(variantPayload(1), { db: dbT, headers: { 'X-Shopify-Triggered-At': '2026-12-07T10:00:00.000001Z' } });
  net = healthyNet();
  await post(variantPayload(1, '950.00'), { db: dbT, headers: { 'X-Shopify-Triggered-At': '2026-12-07T10:05:00.000001Z' } });
  net.wpBatchCalls = 0;
  await runCron(dbT);
  check('حدث أحدث نجح ⇒ الـ Cron بيشيل القديم stale_event_skipped من غير كتابة', dbT.logs.at(-1)?.type === 'stale_event_skipped' && dbT.retry.size === 0 && !net.wpBatchCalls, JSON.stringify(types(dbT)));

  // هـ) نتيجة نهائية من السيرفر (sku_mismatch) ⇒ تتسجّل وتتمسح
  net = healthyNet(); net.wpBatch = status(429);
  const dbM = makeDB();
  await post(variantPayload(1), { db: dbM });
  net = healthyNet(); net.wpBatch = (b) => batchOk(b, { status: 'sku_mismatch', message: 'wc_sku=X' });
  await runCron(dbM);
  check('sku_mismatch نهائي ⇒ بيتسجّل والصف اتمسح', dbM.logs.at(-1)?.type === 'sku_mismatch' && dbM.retry.size === 0, JSON.stringify(dbM.logs.at(-1)));

  // و) بعد ٩٦ محاولة ⇒ wp_update_failed نهائي
  net = healthyNet(); net.wpBatch = status(429);
  const dbX = makeDB();
  await post(variantPayload(1), { db: dbX });
  dbX.retry.get('1000').attempts = 96;
  net = healthyNet();
  await runCron(dbX);
  check('٩٦ محاولة ⇒ wp_update_failed نهائي والصف اتمسح من غير نداء', dbX.logs.at(-1)?.type === 'wp_update_failed' && dbX.retry.size === 0 && !net.wpBatchCalls, JSON.stringify(dbX.logs.at(-1)));

  // ز) أكتر من ٢٤ ساعة ⇒ نهائي
  net = healthyNet(); net.wpBatch = status(429);
  const dbA = makeDB();
  await post(variantPayload(1), { db: dbA });
  dbA.retry.get('1000').first_queued_at = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  net = healthyNet();
  await runCron(dbA);
  check('> ٢٤ ساعة ⇒ wp_update_failed نهائي', dbA.logs.at(-1)?.type === 'wp_update_failed' && dbA.retry.size === 0, JSON.stringify(dbA.logs.at(-1)));
}

suite('٩. الأحدث بيكسب في الطابور');
{
  net = healthyNet(); net.wpBatch = status(429);
  const db = makeDB();
  await post(variantPayload(1, '900.00'), { db, headers: { 'X-Shopify-Triggered-At': '2026-12-07T10:00:00.000001Z' } });
  await post(variantPayload(1, '950.00'), { db, headers: { 'X-Shopify-Triggered-At': '2026-12-07T10:05:00.000001Z' } });
  check('صف واحد فقط والسعر الأحدث', db.retry.size === 1 && db.retry.get('1000').regular_price === '1050.00', JSON.stringify([...db.retry.values()]));
  check('الصف الأقدم اتسجّل stale_event_skipped', types(db).includes('stale_event_skipped'), JSON.stringify(types(db)));
}

suite('١٠. الشاملة (bulk_sync_all) + 525 ⇒ نفس cursor والحجوزات اترجّعت');
{
  const edges = Array.from({ length: 25 }, (_, i) => ({ node: {
    id: `gid://shopify/ProductVariant/${9000 + i}`, sku: `B / ${i}`, price: '500.00', compareAtPrice: null,
    metafield: { value: String(8000 + i) } } }));
  const gql = () => new Response(JSON.stringify({ data: { productVariants: { pageInfo: { hasNextPage: true, endCursor: 'CUR2' }, edges } } }), { status: 200 });
  const call = async (db) => {
    const res = await worker.fetch(new Request('https://w/?action=bulk_sync_all&cursor=CUR1', { headers: { Authorization: 'Bearer worker-secret' } }), { ...ENV, DB: db }, ctx);
    return res.json();
  };

  net = healthyNet(); net.gql = gql; net.wpBatch = status(525);
  const db = makeDB();
  const body = await call(db);
  check('525: rateLimited=true ونداء واحد بس ومفيش error', body.rateLimited === true && net.wpBatchCalls === 1 && body.results.error === 0 && body.deferred === 25, JSON.stringify({ rl: body.rateLimited, calls: net.wpBatchCalls, r: body.results, d: body.deferred }));
  check('nextCursor = نفس cursor الصفحة', body.nextCursor === 'CUR1' && body.hasMore === true, JSON.stringify({ n: body.nextCursor }));
  check('صف wp_unavailable_queued لكل variant والحجوزات اترجّعت (مفيش طابور للشاملة)', db.logs.length === 25 && db.logs.every(l => l.type === 'wp_unavailable_queued') && db.retry.size === 0 && [...db.state.values()].every(s => s.last_triggered_at == null), JSON.stringify([...new Set(types(db))]));

  net = healthyNet(); net.gql = gql;
  const db2 = makeDB();
  const ok = await call(db2);
  check('الشاملة السليمة: ٢٥ نجاح بدفعتين', ok.results.success === 25 && net.wpBatchCalls === 2 && ok.nextCursor === 'CUR2', JSON.stringify({ r: ok.results, calls: net.wpBatchCalls }));
}

suite('١١. كاش توكن OAuth + تجديد عند 401');
{
  // الكاش على مستوى الـ isolate (module) — الشاملة بتنده GraphQL مرتين من غير OAuth تاني
  const edges = [{ node: { id: 'gid://shopify/ProductVariant/1', sku: 'S', price: '1', compareAtPrice: null, metafield: null } }];
  const okGql = () => new Response(JSON.stringify({ data: { productVariants: { pageInfo: { hasNextPage: false, endCursor: null }, edges } } }), { status: 200 });
  const bulk = (db) => worker.fetch(new Request('https://w/?action=bulk_sync_all', { headers: { Authorization: 'Bearer worker-secret' } }), { ...ENV, DB: db }, ctx);

  net = healthyNet(); net.gql = okGql;
  await bulk(makeDB()); const afterFirst = net.oauthCalls || 0;
  await bulk(makeDB()); await bulk(makeDB());
  check('نداءات OAuth ماتزيدش بعد أول مرة (الكاش شغّال)', (net.oauthCalls || 0) === afterFirst, `${afterFirst} ثم ${net.oauthCalls}`);

  // 401 على GraphQL ⇒ مسح الكاش + توكن جديد + إعادة المحاولة (مش فشل الصفحة)
  let n = 0;
  net.gql = (opts) => (++n === 1) ? new Response('{"errors":"unauthorized"}', { status: 401 }) : okGql();
  const before = net.oauthCalls || 0;
  const res = await bulk(makeDB());
  const body = await res.json();
  check('401 ⇒ توكن جديد وإعادة محاولة والصفحة نجحت', body.ok === true && (net.oauthCalls || 0) === before + 1 && n === 2, JSON.stringify({ ok: body.ok, oauth: (net.oauthCalls || 0) - before, n }));
}

suite('١٢. get_config · get_retry_queue · diag · ترتيب الفروع');
{
  net = healthyNet();
  const db = makeDB();
  const get = (q, h = { Authorization: 'Bearer worker-secret' }) => worker.fetch(new Request('https://w/?action=' + q, { headers: h }), { ...ENV, DB: db }, ctx);

  const cj = await (await get('get_config')).json();
  check('get_config: version=1.6.0 + retryQueue كل ١٥ دقيقة', cj.version === '1.6.0' && cj.retryQueue?.cron === '15min' && cj.retryQueue?.maxAttempts === 96, JSON.stringify(cj));

  net.wpBatch = status(429);
  await post(variantPayload(2), { db });
  const qj = await (await get('get_retry_queue')).json();
  check('get_retry_queue: العدد + أقدم + الصفوف', qj.ok && qj.pending === 2 && qj.rows.length === 2 && qj.oldest && qj.rows[0].variant_id === '1000', JSON.stringify(qj));
  check('get_retry_queue بيطلب Bearer', (await get('get_retry_queue', {})).status === 401);

  net.wpBatch = (b) => batchOk(b);
  net.gql = () => new Response(JSON.stringify({ data: { currentAppInstallation: { accessScopes: [{ handle: 'read_products' }] } } }), { status: 200 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => String(url).includes('/variation-price/0') ? new Response('{}', { status: 404 }) : realFetch(url, opts);
  const dj = await (await get('diag')).json();
  globalThis.fetch = realFetch;
  check('diag: فيه فحص D1 retry queue', dj.checks.some(c => c.label === 'D1 retry queue' && c.ok), JSON.stringify(dj.checks.filter(c => /queue/.test(c.label))));

  // الويبهوك لازم يفضل قبل حارس WORKER_SECRET (شوبيفاي مابتبعتش Authorization)
  net = healthyNet();
  const r = await post(variantPayload(1));
  check('الويبهوك بيشتغل من غير Authorization (قبل حارس WORKER_SECRET)', r.status === 200 && r.logs[0]?.type === 'synced', JSON.stringify(r.logs));
}

// ══════════════════════════════════════════════════════
console.log(failures ? `\n❌ ${failures} فحص فشل\n` : '\n✅ كل الفحوص عدّت\n');
process.exit(failures ? 1 : 0);
