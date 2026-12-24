# AGENTS.md — إزاي أي agent CLI يشغّل المشروع ده

اقرأ الملف ده الأول. المشروع كله بيشتغل بمفتاح واحد مجاني، ومفيش خطوة مدفوعة.

## التشغيل

```bash
cp .dev.vars.example .dev.vars
# حط GEMINI_API_KEY (ببلاش من aistudio.google.com/apikey)
npm run dev
```

السيرفر على `http://localhost:8787`. لو المفتاح ناقص، `/api/chat` هيرجع خطأ واضح — متحاولش تخمّن مفتاح.

## الـAPI

| المسار | الشغل |
| --- | --- |
| `POST /api/chat` | `{message, threadId?}` → رد + `provider` + `model` |
| `GET /api/dashboard` | حالة كاملة: الموديلات والمفاتيح، الجلسات، المشاريع، الرندرات |
| `POST /api/project/new` | `{title}` → مشروع جديد (التطبيق بيبدأ فاضي، مفيش محتوى جاهز) |
| `POST /api/project/script` | `{id}` → سكريبت + shot list جاهز للرندر |
| `POST /api/project/caption` | `{id}` → كابشن + هاشتاجات |
| `POST /api/project/save` | `{id, title?, script?, caption?}` — تعديل أي حاجة |
| `POST /api/project/stage` | `{id, stage}` — `idea` / `script` / `rendered` / `posted` |
| `POST /api/project/render` | `{id}` → يبعت الـshot list لـGitHub Actions |
| `GET /api/project/get?id=` | مشروع واحد بكل تفاصيله |
| `GET /api/health` | الموديلات المتاحة والموديل اللي هيستخدمه |

أوامر الشات: `/script موضوع`، `/caption موضوع`، `/ideas 5`، `/remember حاجة`، `/facts`، `/forget 1`، `/new`.

## قواعد لازم تتبعها

- **متكتبش مفتاح في الكود ولا في الريبو.** المفاتيح في `.dev.vars` محلياً، وفي `wrangler secret` على Cloudflare.
- **الريبو public**: متحطش أي محتوى شخصي (سكريبتات، كابشنات، أسماء) جواه. المحتوى بيمشي كـinput أو في KV.
- **الرندر مش سيرفر ٢٤ ساعة**: هو GitHub Actions. لو حد طلب "سيرفر دايماً شغال" قوله الحقيقة.
- **العربي الأول**: أي نص بيتكتب للمستخدم بالعامية المصرية. المصطلح الإنجليزي بس اللي المصري بيقوله فعلاً.
- **اتأكد من الموديل مش من الذاكرة**: `GET /api/health` بيقولك إيه الشغال دلوقتي.
- **الفيديو بيتشاف قبل ما يتسلّم**: `./render/bin/reel frames` وافتح الصورة، متعتمدش على إن الرندر نجح.

## النشر

- **الموقع (Pages، مشروع `onion`)**: المسار `/dl/...` فيه ملفات **مش في الريبو** (زي فيديو اللينك اللي بيتبعت للمتابعين)، لأن الريبو public. لو نشرت من `public/` على طول، المسار بيتمسح واللينك بيرجع 404. انسخ فولدر `dl` مع البيلد:

```bash
rm -rf /tmp/onionbuild && cp -a public /tmp/onionbuild
mkdir -p /tmp/onionbuild/dl && cp -a /workspace/onion-assets/dl/. /tmp/onionbuild/dl/   # لو مش موجودة، نزّلها من اللينك الحي الأول
./node_modules/.bin/wrangler pages deploy /tmp/onionbuild --project-name onion --branch main
```

- **الـAPI**: `wrangler deploy` من جذر الريبو (بينشر `src/` و`public/` مع بعض، ومش بيلمس مشروع Pages).
- **الداشبورد**: مشروع Pages اسمه `onion-dash-v2` من فولدر `dash`.
  (المشروع القديم `onion-dash` بقى صفحة تحويل بس — الـFunctions بتاعته في بيئة الإنتاج بترجع 530/1016
  مهما اتعمل نشر، فمافيش داعي تنشر عليه تاني. اللي بيشتغل هو `onion-dash-v2`.)

## الموديلات

`src/router.js` بيختار provider حسب نوع الشغل: شات قصير → Groq الأول (أسرع)، سكريبت → Gemini الأول (أكتب)، وأي فشل → اللي بعده. موديل رجع 503 بيتخطى دقيقة، وموديل اتشال (404) بيتخطى ساعة. لو عايز تغيّر الترتيب، عدّل `TASKS` في `src/router.js` و`PREFERRED` في `src/providers.js`.

## الرندر

نفس الـshot list بيتقدر يترندر بموتورين تانيين في نفس الـworkflow (`engine: hyperframes` أو `engine: remotion`) — `python3 render/engines.py` بيجهّز المشروع، والتفاصيل في `render/README.md`.

```bash
./render/bin/reel render shotlist.json -o out/reel.mp4 --preset veryfast
./render/bin/reel probe out/reel.mp4
./render/bin/reel frames out/reel.mp4 --at 1,4 --out out/frames
```

تفاصيل الفيديو (الستايلات، الأنيميشن، المونتاج) في `render/AGENTS-reel.md` و`render/README.md`.
