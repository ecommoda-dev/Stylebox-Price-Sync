<div dir="rtl" style="text-align: right;">

# مزامنة أسعار Stylebox (`Stylebox-Price-Sync`)

![version](https://img.shields.io/badge/version-v1.7.0-blue)

**بتعمل إيه:** بتستقبل ويبهوك `PRODUCTS_UPDATE` من Shopify وبتزامن سعر أي
variant مربوط بـ `custom.wordpress_variation_id` مع WooCommerce (stylebox.online)
تلقائيًا، مع هامش سعر ثابت (`PRICE_DIFFERENCE`) وTriple-check (SKU + GTIN).
فيها كمان مزامنة شاملة يدوية (`bulk_sync_all`) لكل الكتالوج صفحة صفحة.
**مين بيستخدمها:** حسابات / إدارة المخزون — تشغيل تلقائي بالكامل، الواجهة للمراقبة والمزامنة الشاملة اليدوية بس.
**الإصدار:** Worker `v1.7.0` · الواجهة `v1.8.0`   ← الاتنين مستقلين (v1.7.0 = سطرين شوبيفاي في diag · v1.5.0 = مسح سجلات من شاشة السجل · v1.4.0 = حل الـ 429: دفعات + circuit breaker + استئناف). خط الأساس
وقت النقل لـ git كان `v1.0.0`/`v1.0.0` (26-08-2026)؛ الرفع الحالي من جردة
12-09-2026 (دفعات ١+٢+٣ في v1.1.0، ودفعات ٤+٥ في v1.2.0)، و`v1.2.1` (24-09-2026)
بتاعة `check-log-values.mjs` المصلَّح + تسجيل الـ١٦ قيمة كاملة في
`log-values.json` + الحارس الديناميكي (الطبقة ٥ — `ecommoda-worker-builder`
Step 7-ج).

## الروابط

```
الواجهة    : https://ecommoda-dev.github.io/Stylebox-Price-Sync/
الـ Worker : https://stylebox-price-sync-worker.ecommoda-dev.workers.dev
اسم الـ Worker في الداشبورد: stylebox-price-sync-worker     ← لازم يطابق name في wrangler.toml
```

## الـ Endpoints

| المسار / `?action=` | بيعمل إيه |
|---|---|
| `POST /webhook` | مستقبِل ويبهوك Shopify `PRODUCTS_UPDATE` — HMAC بـ `CLIENT_SECRET` (مش `SHOPIFY_WEBHOOK_SECRET` — مسجّل عن طريق Webhook Control Center) |
| `check_employee` / `register_pin` / `verify_employee` / `log_logout` / `get_employees` | Universal D1 Auth القياسي |
| `bulk_sync_all` | صفحة واحدة (40 variant) من كل الكتالوج — بترجع `cursor` للصفحة الجاية. **v1.4.0:** بتتخطّى كاش «آخر مزامنة» (`force`) وبتبعت الصفحة على دفعتين (≈ نداءين لووردبريس). الرد: `ok` · `scanned` · `linked` · `results` (عدّادات الخمس مفردات) · `deferred` · `rateLimited` · `retryAfterSec` · `hasMore` · `nextCursor` · `done`. لو `rateLimited:true` فـ `nextCursor` = **نفس cursor الصفحة** والواجهة بتعيدها بعد انتظار |
| `diag` | فحص ذاتي **بدون أي كتابة**: الأسرار (أسماء وأطوال بس) · `PRICE_DIFFERENCE` **بقيمتها** (var مش سر، وهي الفخ الموثّق تحت) · D1 والجدولين · شوبيفاي OAuth والصلاحيات و`throttleStatus` و`actualQueryCost` · **(v1.7.0)** `تطبيق شوبيفاي (Custom App)` (الاسم · Client ID) و`شوبيفاي API version` (المطلوب · الفعلي من هيدر `X-Shopify-API-Version` — أحمر لو مختلفين، من نفس ثابت `SHOPIFY_API_VERSION` اللي بيستخدمه `shopifyGQL`) · endpoint ووردبريس القديم (GET على variation وهمي، 404 = شغّال والسر مقبول) **+ endpoint الدفعات** (`POST variation-prices` بـ `items: []` — **400 = شغّال**، `404` = السنيپت لسه ما اتلصقش، `401/403` = السر غلط) |
| `delete_logs` | **(POST)** مسح صفوف من سجل العمليات. `mode:'ids'` (المحدد، ≤500) أو `mode:'filter'` (كل المطابق للفلاتر؛ `expectedTotal` + `untilTs` إلزاميين، سقف 5000 في النداء ويرجّع `remaining`). مقيّد بـ `tool` الأداة من الكود، وlogin/logout مستثنيين، والموظف لازم نشط. المطابق فعليًا > `expectedTotal` → **409** ومفيش مسح. **مفيش تراجع** — كل عملية بتكتب صف `logs_deleted`. الرد: `ok` · `deleted` · `remaining` · `logged` |
| `get_retry_queue` | **(v1.6.0)** طابور الإعادة (قراءة فقط): `pending` · `oldest` · `rows` (أول ٢٠) — بيغذّي كارت ⏳ في الواجهة |
| `get_config` | نسخة الـ Worker (`WORKER_VERSION`) — الواجهة بتقارنها بـ `MIN_WORKER_VERSION` عندها وبتحذّر لو الـ Worker أقدم (Promote ناقص / rollback) |
| `get_logs` / `get_logs_count` / `get_logs_export` | سجل العمليات — فلترة وعدّ وترتيب **كلهم server-side**. الفلاتر المقبولة على التلاتة بنفس المجموعة: `employees` · `types` (CSV) · `search` (بيدوّر في **`sku`**) · `searchNotes` · `dateFrom` · `dateTo` · `sortBy`/`sortDir` (على `get_logs` بس). و`get_logs_export` بيرجّع `cap` و`total` و`truncated` جنب الصفوف |

## الاتصال بـ WordPress — endpoint الدفعات (v1.4.0)

```
POST https://stylebox.online/wp-json/ecommoda/v1/variation-prices      ← الوحيد اللي الـ Worker بينادي عليه دلوقتي
Header: X-Sync-Header-Secret: <SYNC_SECRET>
Body : { items: [{ variation_id, expected_sku, expected_gtin, regular_price, sale_price }] }   (≤ 50 item، الـ Worker بيبعت 20)
Reply: { success, summary, results[] }  — results بنفس ترتيب المدخلات + index
        status: updated | unchanged | sku_mismatch | gtin_mismatch | not_found | bad_request | save_failed
        (HTTP 200 حتى لو فيه items فاشلة — الفشل الجزئي مش خطأ HTTP)
الكود: wordpress/variation-prices-snippet.php (للّصق في WPCode من غير <?php جوّه نفس rest_api_init)
```

- الـ routes القديمة (`GET/POST variation-price/{id}`) **لسه على الموقع** للتوافق ومابتتنادّاش من الـ Worker. **متمسحهاش** في الجولة دي.
- **سقف 429 (Hostinger):** نافذة متحركة ≈ ٣٠ نداء / ٣٠–٦٠ ث **مشتركة بين كل الـ Workers**. الميزانية: ٤٠ variant = ٢ نداء (كانت ٨٠). 429 بجسم **فاضي** = السقف → `RateLimitError` → **circuit breaker** (يوقف الدورة، يرجّع الحجوزات، صف `rate_limited` لكل variant، **مفيش إعادة محاولة** جوّه نفس الاستدعاء). 429 بجسم JSON = خطأ عادي.
- **الويبهوك لو اترفض بـ 429 التحديث بيضيع** (شوبيفاي مش هتعيد بعد الـ 200) — التعويض: الصف `rate_limited` + المزامنة الشاملة بتلحقه. طابور D1 + Cron للويبهوك **مؤجل** (Tier 4).
- الكاش `stylebox_price_sync_state` = **آخر قيمة زامنّاها** مش القيمة الفعلية على WC (ممكن «يكدّب» لو السعر اتغيّر بره الأداة). عشان كده الشاملة بتتخطّاه والويبهوك لأ.

## D1

```
tool  : stylebox_price_sync
type  : synced · no_price_change_skipped · not_linked_yet · stale_event_skipped ·
        sku_mismatch · gtin_mismatch · wp_variation_not_found · wp_update_failed ·
        invalid_price · invalid_variant · empty_payload_bug · no_triggered_at_header ·
        hmac_failed · unexpected_error · rate_limited · logs_deleted · login · logout
```

> **`rate_limited`** (v1.4.0): `result=warning` · `stage=write` — صف **لكل variant** ما اتبعتش لأن WordPress رفض بـ 429. مش فشل: الحجز اترجّع والتحديث بيتأجّل (الشاملة بتلحقه).

> ✅ **البند اللي كان هنا اتقفل 24-09-2026 — مش بتعديل كود، بترحيل التسجيل نفسه.**
> `ecommoda-constants` v3.1.0 (§7.1) نقلت جدول `tool`/`type` من السكيل لملف
> `log-values.json` جنب `index.js` في كل ريبو — بالظبط عشان الفجوة اللي كانت
> هنا (تسجيل قيمة جديدة كان محتاج تغليف + رفع + ضغطة Update من أحمد، خطوة
> بشرية مؤجلة اتخرقت ٦ مرات في الستاك). الـ١٦ قيمة كلهم (بما فيهم الستة اللي
> كانوا معلّمين هنا: `invalid_price` · `invalid_variant` · `empty_payload_bug` ·
> `no_triggered_at_header` · `hmac_failed` · `logout`) مسجّلين دلوقتي في
> `log-values.json` بتاع الريبو ده، والدليل آلي: `node check-log-values.mjs`
> (النسخة المصلَّحة — Step 7 في `ecommoda-worker-builder`) بيرجّع exit 0.
> **الدليل من هنا فصاعدًا `log-values.json` نفسه، مش `CLAUDE.md`.**

> **`logs_deleted`** (v1.5.0): `result=success` · `stage=write` — صف تدقيق واحد لكل عملية مسح من الواجهة (`delta` = −العدد، `extra` فيه `mode` والفلاتر والعدد). الصفوف المتمسوحة نفسها **مفيش نسخة احتياطية منها** — الصف ده هو الأثر الوحيد.

> ⚠️ **جدول D1 إضافي:** `stylebox_price_sync_state` (`variant_id` PK ·
> `last_triggered_at` · `last_synced_regular_price` · `last_synced_sale_price` ·
> `updated_at`) — ordering guard (منع حدث قديم يكتب فوق حدث أحدث) + cache
> (تجنّب نداء WordPress من غير داعي). موجود بالفعل، مفيش حاجة تتعمل.
>
> ℹ️ **من v1.2.0:** `last_triggered_at` بقى ممكن يبقى `NULL` — الحجز بيترفع
> (`releaseClaim`) لما الشغل يفشل، عشان إعادة تسليم نفس الحدث تتعالج تاني.
> قبل كده أي فشل كان بيخلّي إعادة المحاولة على نفس الحدث **مستحيلة**
> (`stale_event_skipped` لأن المقارنة `>` صارمة).
>
> ℹ️ وصفوف السجل من v1.2.0 بقى فيها `extra.result` (مفردات `constants` §12:
> `success` · `warning` · `error` · `rejected` · `already`) و`extra.stage`
> (`lookup` / `write`) — وده اللي بيخلّي استعلام خط الأساس يقيس **الكتابة
> المؤكَّدة** مش المحاولات.
>
> ✅ **من v1.2.1: الحارس الديناميكي (الطبقة ٥ — `ecommoda-worker-builder`
> Step 7-ج) شغّال جوّه `writeLog`.** `LOG_REGISTRY` (`§LOG-REG` في `index.js`)
> مبني من الـ١٦ قيمة في `log-values.json`. قيمة `(tool, type)` مش مسجّلة
> **بتتكتب عادي** ومعاها `extra._unregistered = true`، وصف UPSERT بيتحط في
> `log_value_alerts` (جدول مشترك، `constants` §2) — **مفيش رفض كتابة أبدًا**.
> مفيش `writeLogsBatch` في الأداة دي (كتابة صف بصف بس)، فالحارس محتاج مكان
> واحد بس: `writeLog` نفسها — و`safeWriteLog` وكل نداءات `log()` المحلية جوّه
> `processVariant` بتعدّي عليها كلها.
>
> ⚠️ **`log-values.json` فيه `"logAnchors": ["log"]`** — القفلة المحلية
> `const log = async (entry) => safeWriteLog(env.DB, { tool: TOOL_NAME, sku,
> ...entry })` جوّه `processVariant` مش من الأسماء الافتراضية في
> `check-log-values.mjs` (`writeLog` / `safeWriteLog` / …)، فمن غير التسجيل ده
> الفحص الساكن ما كانش هيشوف ١١ من الـ١٦ قيمة خالص — مش تحذير، اختفاء تام
> (نفس عيلة `writeLogBatch` بدون `s` وshorthand `{ tool, type }` الموثّقة في
> السكيل). اتكتشف بمراجعة يدوية لأسماء دوال الكتابة في `processVariant`، مش
> من أوتبوت الفحص نفسه.

## ♻️ طابور الإعادة وأعطال الموقع (v1.6.0 · 07-12-2026)

رجّعنا لـ Price-Sync نفس حماية Stock-Sync (قرار أحمد: "موافق" على الاستعادة):

- **مهلة** `AbortSignal.timeout(25000)` على نداء الدفعة. أي `502/503/504/520–526` أو شبكة/timeout = `WpUnavailableError` (مش `unexpected_error`). **500 مش في القايمة عن قصد.**
- **كاش توكن شوبيفاي** + تجديد عند 401 (`getAccessToken({force:true})`) — النداء الزيادة اتشال من كل ويبهوك.
- **طابور D1** `stylebox_price_sync_retry` (بيتعمل تلقائيًا): `variant_id` PK · `variation_id` · `sku` · `regular_price` · `sale_price` · `triggered_at` · `claimed` · `attempts` · `first_queued_at` · `last_error` · `source` · `updated_at`. صف لكل variant، الأحدث بيكسب، والحجز بيفضل.
- **ويبهوك** اترفض بـ 429 فاضي أو الموقع واقع ⇒ الحدث في الطابور + صف `rate_limited` / `wp_unavailable_queued` (`warning`، `extra.queued=true`). **كان الـ 429 بيضيع التحديث** — البند «طابور D1 + Cron للويبهوك = مؤجل» اتقفل.
- **Cron** `7-59/15 * * * *` (٧ · ٢٢ · ٣٧ · ٥٢ — متزحزح عن Stock-Sync). فاضي = `SELECT` واحد. بيعيد بنداء دفعات واحد (≤٢٠)، حارس الترتيب شغّال، والسقف **٩٦ محاولة أو ٢٤ ساعة** ⇒ `wp_update_failed` نهائي. لسه فاشل ⇒ `attempts+1` بلا صف سجل جديد.
- **الشاملة:** أول عطل موقع = نفس سلوك الـ 429 (circuit breaker + إعادة الصفحة من نفس الـ cursor).
- **الاختبارات:** `node test.mjs` (١٢ قسم) و`node check-html.mjs` اتضافوا — اتنقلوا من Stock-Sync بنفس الفكرة.
- **الواجهة v1.6.0:** كارت «⏳ طابور الإعادة» + نوع السجل `wp_unavailable_queued`، و`MIN_WORKER_VERSION = 1.6.0`.

**قرارات:** Cron ١٥ دقيقة (أحمد: "موافق ربع ساعة"). **مرفوض:** بوابة ووردبريس موحّدة. **مؤجّل:** توحيد هيدر السر (`X-Sync-Header-Secret` → `X-EcomModa-Secret`)، شاشة السجل بالمعيار الجديد (لو ماتعملتش في نفس الجلسة، افتح بند 🟡 تحت).

```sql
SELECT variant_id, sku, regular_price, sale_price, attempts, first_queued_at, last_error FROM stylebox_price_sync_retry ORDER BY first_queued_at;
```

## المضبوط فعليًا في الداشبورد

> اللي **متظبط بالفعل** — مش اللي المفروض يكون.

```
Bindings : DB → ecommoda-dev-logs
Secrets  : WORKER_SECRET · CLIENT_ID · CLIENT_SECRET · SYNC_SECRET
Vars     : SHOP_DOMAIN · WP_BASE_URL · PRICE_DIFFERENCE   ← من [vars] في wrangler.toml بعد النقل
Build watch paths : * الافتراضي (مش مضيّقة — راجع §13-ب لو حابب تضيّقها)
```

⚠️ **`PRICE_DIFFERENCE` ليها fallback في الكود** (`getPriceDiff` بترجع `0`
لو القيمة غايبة أو مش رقم) — لو ضاعت في النقل، الأداة بتفضل شغّالة وتكتب
`synced` بصمت **بسعر من غير أي فرق**. القيمة اتأكَّدت `100` من
`extra.priceDifference` في صفوف D1 حية بتاريخ 26-08-2026 — **لازم Ahmed
يتأكد بعينه من Settings → Variables إنها لسه `100` بعد أول Promote.**

## CORS

`ALLOWED_ORIGINS` صارمة (بس `https://ecommoda-dev.github.io`) — لأن الأداة
**كتابة** (بتكتب أسعار على WooCommerce)، مش قراءة فقط.

## خط الأساس بعد النقل

> الأداة دي مالهاش أرقام واجهة ثابتة (مفيش صفحة "إحصائيات") — البديل من D1
> قبل النقل مباشرة (26-08-2026)، بدل زرار "تحديث" (راجع §0-ب):

```
> 🔴 **الأرقام اللي تحت مابقتش صالحة للمقارنة.** `ecommoda-constants` §7.1
> بيوثّق **تنظيف سجل D1 بتاريخ 12-09-2026** (قرار أحمد، بلا نسخ احتياطية):
> اتمسح **11,890 صف** من `stylebox_price_sync` وفضل **755** بس، وأقدم صف بقى
> `2026-09-09T22:00:10Z`. فأي مقارنة بأرقام 26-08 دي **بتقيس التنظيف مش
> الأداة**.
>
> ⚠️ وكمان الاستعلامات دي بتعدّ `type` لوحده — يعني بتقيس **المحاولات** مش
> الكتابة المؤكَّدة (`worker-builder` Step 5A ⑭). من v1.2.0 بقى ينفع تتقاس صح:

**الصيغة الصحيحة من v1.2.0 (بتقيس الكتابة الفعلية):**

```sql
SELECT type, json_extract(extra,'$.result') AS result, COUNT(*) AS n FROM logs WHERE tool = 'stylebox_price_sync' GROUP BY type, result ORDER BY n DESC;
```

**خط الأساس التاريخي (26-08-2026) — للسياق بس، اتمسح أغلبه في تنظيف 12-09:**

```
إجمالي logs لـ tool='stylebox_price_sync' (26-08-2026، قبل التنظيف):
  no_price_change_skipped : 3750
  synced                  : 812
  sku_mismatch             : 450   ⚠️ عدد كبير — يستاهل مراجعة، مش بند نقل
  not_linked_yet           : 86
  login                    : 11
  stale_event_skipped      : 1

variants متتبَّعة في stylebox_price_sync_state: 801
الباقي بعد تنظيف 12-09-2026: 755 صف (constants §7.1)
```

## فخاخ الأداة دي

- **الهيدر `X-Sync-Header-Secret` مختلف عن الاسم القياسي `X-EcomModa-Secret`**
  المستخدم في باقي أدوات WooCommerce (`woocommerce-sync-helper` §3). ده موجود
  في الكود المنشور فعليًا — سلوك قائم، مش غلطة نقل، ومتغيّرش من غير طلب صريح.
- **حارس `WORKER_SECRET` الغايب اتضاف في v1.1.0** — قبل كده لو السر ضاع أو
  اتضاف من غير Promote، القالب كان بينتج السلسلة الحرفية `"Bearer undefined"`
  فأي طلب بالهيدر ده بيعدّي. لو شوفت `WORKER_SECRET غير مضبوط` في رد الـ
  Worker، ده الحارس شغّال — ضيف السر واعمل Promote.
- **`updateLastSyncedPrice` كانت `UPDATE` على صف ممكن ميكونش موجود** (اتصلّحت
  في v1.1.0 كـ upsert). الصف بيتعمله INSERT جوّه `claimIfNewer` بس، واللي
  بتتخطّى في مسار `no_triggered_at_header` — فالكاش كان مابيتكتبش في صمت
  و`no_price_change_skipped` عمرها ما كانت تتحقق للحالة دي.
- ✅ **التعليق القديم فوق `wcGetVariationPrice` اتصحّح في v1.2.0.** كان بيقول
  إن endpoint `variation-price` "لسه مش موجود على WordPress" — وده فات أوانه
  (صفوف D1 حية `type='synced'` + `wcResult.success:true` بتأكد إنه شغّال).
  كان متسيّب عمدًا وقت النقل (نقل بايت ببايت)، وبقى مصيدة لأي حد يفتح الملف.
- ✅ **`PRICE_DIFFERENCE` بقى ليها فحص ظاهر من v1.2.0:** `?action=diag` بيرجّع
  **قيمتها الفعلية** (var مش سر) + تحذير صريح لو غايبة أو مش رقم، وزرار
  🩺 في شاشة الإعدادات بيعرضها. قبل كده الطريقة الوحيدة تشوفها كانت قراءة
  `extra.priceDifference` من صفوف D1 باليد. **الفخ نفسه لسه قائم** — القيمة
  الغايبة بتخلّي الأداة تكتب `synced` بصمت بسعر من غير أي فرق — بس بقى ليه
  كاشف.
- **٤٥٠ صف `sku_mismatch`** — رقم كبير نسبيًا لأداة شغّالة بانتظام. مش
  مشكلة نقل، بس يستاهل Ahmed يشوفها لو فاضي.

## استرجاع النسخ القديمة

> ده بديل الـ tags — دفع الـ tags ممنوع من جلسات Claude Code السحابية.

```
مفيش نسخ HTML مرقّمة قديمة في الريبو وقت النقل — Index.html نسخة واحدة بس.
```

## مواءمة 18-11-2026 — Worker v1.3.0 · الواجهة v1.3.0

> مواءمة مع إصدارات المهارات الحالية (`worker-builder` v4.0.0 · `html-builder` v9.1.0 · `constants` v6.0.0 · `shopify-graphql-helper` v3.0.1 · `woocommerce-sync-helper` v2.1.0). **صفر تغيير في منطق المزامنة.**

| الحاجة | قبل | بعد |
|---|---|---|
| إصدار Shopify API | `2026-01` | **`2026-10`** — وثيقة `productVariants` اتفحصت على Shopify MCP (مفيش `barcode` ولا ميوتيشن محتاجة `@idempotent` في الأداة) |
| `getAccessToken` | محاولة واحدة | **3 محاولات + backoff** (`OAUTH_MAX_ATTEMPTS`) — التوكن مشترك بين كل Workers الستاك |
| تكلفة الاستعلام | `throttleStatus` بس | + `actualQueryCost` في `diag` و`queryCost` تفصيلي في `bulk_sync_all` (للقياس بس) |
| `diag` | — | + صف `read_all_orders` (معلومة، مش شرط — الأداة مابتقراش أوردرات) |
| الواجهة | خروج يدوي بـ`confirm` · مفيش خروج تلقائي | **خروج تلقائي 60 د** (بيتأجّل أثناء المزامنة الشاملة) + خروج يدوي فوري · لون النص الثانوي `#4b5563` |

## بصمة المهارات

> الصيغة والقواعد والمهارات اللي بتدخل الجدول → `ecommoda-skill-versioning`
> Step 4. مهارة مالهاش رقم إصدار مابتدخلش الجدول.

| المهارة | الإصدار وقت آخر تعديل |
|---|---|
| ecommoda-worker-builder | v4.6.1 |
| ecommoda-html-builder | v10.7.0 |
| ecommoda-constants | v6.0.1 |
| shopify-graphql-helper | v3.2.0 |
| woocommerce-sync-helper | v2.2.0 |

آخر مطابقة: 28-12-2026 · `index.js` v1.7.0 · `index.html` v1.9.0 (html-builder v10.7.0 — صفر تغيير Worker · صفر `min`)
محرّك الجدول: `EcoTable` v1.0.0 (28-12-2026 · `index.html` v1.9.0) — `logTable` وضع server بنفس باراميترات `get_logs*` (`employees` · `types` · `search` = SKU · `searchNotes` = الملاحظات · `dateFrom/dateTo` · `sortBy` = مفاتيح `LOG_SORT_COLUMNS` منها `result`). «إجمالي السجل» بلا فلاتر لسه بنداء `get_logs_count` التالت (في `setUpdated`). التحديد للصفحة المعروضة وبيتصفّر مع أي تحميل، و`delete_logs` بنفس الجسم `{employee, mode:'ids', ids}`. الخروج بقى بيصفّر السجل والفلاتر (`logTable.reset()` — قبل كده ماكانش بيصفّرهم). `check-html.mjs` بيعرف `EcoTable`.
🔴 معلّقة:
- ✅ **07-12-2026 (واجهة v1.8.0، بلا تغيير Worker):** شاشة السجل متطابقة مع `Stylebox-Stock-Sync`: زرار «🚨 مسح السجلات» واحد (أحمر، مقفول لحد التحديد) بدل «مسح المحدد» + «مسح كل المطابق للفلاتر»، وزرار «⬇ تصدير XLSX» وتحديث بنفس اللون الأخضر. **«مسح كل المطابق للفلاتر» اتشال من الواجهة فقط** — `delete_logs mode:'filter'` لسه شغّال في الـ Worker.
- ✅ **اتقفل 07-12-2026:** خطأ `Cannot access 'loginMode' before initialization` — كتلة Init (`loadEmployeesList()` …) كانت بتتنادى قبل `let loginMode` في §AUTH-JS، فلما الإعدادات تكون ناقصة (جهاز جديد) كانت بترمي وتوقّف باقي السكربت (حتى `initLogFilters`). اتنقلت لآخر السكربت.
- ✅ **اتقفل 07-12-2026:** طابور D1 + Cron للويبهوك (v1.6.0).
- ⚠️ **اختبار حي بعد نشر v1.6.0:** `get_config` = `1.6.0` · 🩺 فحص النظام ⇒ `D1 retry queue ✅` · Cloudflare → Triggers يعرض `7-59/15 * * * *` · بعد أول 429 حقيقي: `rate_limited` (queued) ثم `synced` بـ `origin=retry_queue`.
- 🟡 **`PRICE_DIFFERENCE`: تعارض بين الوثائق والـ `wrangler.toml`** — `CLAUDE.md` فوق بيقول `100` متأكَّدة من D1 (26-08-2026)، و`wrangler.toml` فيه `"0"`. اتلاحظ في جلسة v1.4.0 ومالمستوش — تحقق من 🩺 فحص النظام (بيعرض القيمة الفعلية) قبل أول مزامنة شاملة.
- 🟡 **POST القديم `variation-price/{id}` مابينادّيش `WC_Product_Variable::sync()`** (بيمسح transients بس) — تحسين آمن اختياري على سنيپت ووردبريس القديم، مش شرط.
- 🟡 **٤٥٠ صف `sku_mismatch`** في خط الأساس القديم — رقم كبير نسبيًا لأداة
  شغّالة بانتظام، ومش مشكلة كود. (أغلب الصفوف دي اتمسحت في تنظيف 12-09،
  فالمراجعة بقت على الصفوف الجديدة.)
- 🟡 **Build watch paths** (chip لـ`index.js` وchip منفصل لـ`wrangler.toml`) — إعداد في داشبورد Cloudflare مش في الريبو، ماتأكدش منه من الجلسة دي.
- ✅ **اتقفل 28-12-2026:** شاشة السجل على `EcoTable` (بلوكي `ECO-TABLE:css/js` في `index.html` — ⛔ ممنوع تعديلهم هنا، التحديث بـ `sync.mjs` من المهارة). قبل/بعد اتقارن على Worker وهمي (jsdom — مفيش Chromium في الجلسة)، والقديم تحت تاريخ.
- ✅ **اتقفل 07-12-2026:** شاشة السجل بالمعيار الجديد (فلاتر رأس العمود + قايمة `position:fixed` + chips + رؤوس ثابتة + سحب العرض) — الواجهة v1.7.0. اتجرّبت بـ Playwright (فتح/اختيار متعدد/Enter/Esc/سحب/ترتيب/مسح). ⚠️ لسه: فلتر الأرقام/الوقت وتوكنز البحث (§4–§5) مش مطبّقة — البحث نص واحد زي الـ Worker.
- ⚠️ **اختبار حي لازم بعد النشر (v1.5.0):** (١) `get_config` = `1.5.0` (Promote) · (٢) افتح السجل، حدّد صفّين وامسحهم، وراجع إن صف `logs_deleted` اتكتب · (٣) جرّب «مسح كل المطابق» بفلتر ضيّق جدًا الأول. **ملاحظة:** أي موظف نشط يقدر يمسح (مفيش نظام صلاحيات في الأداة) — لو عايز تقصره على حد معيّن قولّي.
- ⚠️ **اختبار حي لازم بعد النشر (v1.4.0):** (١) الصق `wordpress/variation-prices-snippet.php` على الموقع **الأول** (قبل نشر الـ Worker) · (٢) `?action=diag` ← `WooCommerce batch endpoint` ✅ (400) · (٣) `get_config` = `1.4.0` · (٤) مزامنة شاملة صفحة واحدة ثم الكاملة، وراجع استعلامات السجل (صفر `WP GET failed`، `log_value_alerts` فاضي).
- ⚠️ **اختبار حي لازم بعد النشر:** Worker على API `2026-10` — اضغط 🩺 فحص النظام (لازم `Shopify OAuth ✅`)، وبعدين غيّر سعر variant في شوبيفاي وتأكد إن صف `synced` اتكتب.

> سطر **🔴 معلّقة** = أي بند كاسر **معروف ومتقرر تأجيله**، بسببه.
> `— لا شيء` معناها مفيش. **بند 🔴 متأجل من غير ما يتكتب هنا = بند ضايع** —
> مفيش ملف تاني في المشروع بيتتبّعه.

## مسائل مفتوحة

- Build watch paths لسه على الافتراضي (`*`) — تضييقها لـ `index.js` +
  `wrangler.toml` اختياري (§13-ب في `ecommoda-tool-migration-playbook`)، مش
  إلزامي، بس بيقلل نشر Worker بلا داعي عند تعديل HTML بس.

---

آخر تحديث: 28-12-2026 — واجهة v1.9.0: html-builder v10.7.0 — السجل على `EcoTable` · الإعدادات محدودة الارتفاع · فحص النظام الموحّد · شاشة الدخول على القالب 22 (صفر تغيير Worker). · 28-12-2026 — v1.7.0: مواءمة worker-builder v4.6.1 — سطرين شوبيفاي في diag (التطبيق + API version المطلوب/الفعلي) وثابت `SHOPIFY_API_VERSION` واحد للنداء والفحص (صفر تغيير في منطق المزامنة، والواجهة زي ما هي). · 07-12-2026 — واجهة v1.8.0: زرار 🚨 مسح السجلات الموحّد + توحيد أزرار السجل. · 07-12-2026 — v1.6.0: مهلة + 52x + كاش توكن + طابور إعادة + Cron ١٥ دقيقة + كارت الطابور. · 21-11-2026 — 23:10 — v1.5.0: مسح سجلات من شاشة السجل (المحدد / كل المطابق للفلاتر) + صف تدقيق `logs_deleted`

</div>
