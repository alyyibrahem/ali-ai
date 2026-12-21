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
| `GET /api/dashboard` | حالة كاملة: الصفحة، البنك، المراحل، الموديلات، الرندرات |
| `POST /api/video/next` | ياخد أول موضوع مش مبدوء من الـ٣٠ |
| `POST /api/video/script` | `{n}` → سكريبت + shot list جاهز للرندر |
| `POST /api/video/caption` | `{n}` → كابشن + هاشتاجات |
| `POST /api/video/stage` | `{n, stage}` — `idea` / `script` / `rendered` / `posted` |
| `POST /api/video/render` | `{n}` → يبعت الـshot list لـGitHub Actions |
| `GET /api/health` | الموديلات المتاحة والموديل اللي هيستخدمه |

أوامر الشات: `/script موضوع`، `/caption موضوع`، `/ideas 5`، `/remember حاجة`، `/facts`، `/forget 1`، `/new`.

## قواعد لازم تتبعها

- **متكتبش مفتاح في الكود ولا في الريبو.** المفاتيح في `.dev.vars` محلياً، وفي `wrangler secret` على Cloudflare.
- **الريبو public**: متحطش أي محتوى شخصي (سكريبتات، كابشنات، أسماء) جواه. المحتوى بيمشي كـinput أو في KV.
- **الرندر مش سيرفر ٢٤ ساعة**: هو GitHub Actions. لو حد طلب "سيرفر دايماً شغال" قوله الحقيقة.
- **العربي الأول**: أي نص بيتكتب للمستخدم بالعامية المصرية. المصطلح الإنجليزي بس اللي المصري بيقوله فعلاً.
- **اتأكد من الموديل مش من الذاكرة**: `GET /api/health` بيقولك إيه الشغال دلوقتي.
- **الفيديو بيتشاف قبل ما يتسلّم**: `./render/bin/reel frames` وافتح الصورة، متعتمدش على إن الرندر نجح.

## الموديلات

`src/router.js` بيختار provider حسب نوع الشغل: شات قصير → Groq الأول (أسرع)، سكريبت → Gemini الأول (أكتب)، وأي فشل → اللي بعده. موديل رجع 503 بيتخطى دقيقة، وموديل اتشال (404) بيتخطى ساعة. لو عايز تغيّر الترتيب، عدّل `TASKS` في `src/router.js` و`PREFERRED` في `src/providers.js`.

## الرندر

```bash
./render/bin/reel render shotlist.json -o out/reel.mp4 --preset veryfast
./render/bin/reel probe out/reel.mp4
./render/bin/reel frames out/reel.mp4 --at 1,4 --out out/frames
```

تفاصيل الفيديو (الستايلات، الأنيميشن، المونتاج) في `render/AGENTS-reel.md` و`render/README.md`.
