# Onion

موقعين منفصلين على نفس الـAPI ونفس الـKV:

| الموقع | الرابط | إيه فيه |
| --- | --- | --- |
| الشات | https://onion-ekf.pages.dev | الشات بس — مفيش لوحة ولا لينك ليها |
| اللوحة | https://onion-dash.pages.dev | لوحة التحكم بس، باسم Dashboard Onion |

كل واحد مشروع Pages لوحده، وكل واحد بيشتغل على الـroot بتاعه من غير ما يعتمد على routing التاني.
الـAPI واحد: Worker اسمه `ali-ai` على https://ali-ai.onion-app.workers.dev، والاتنين بيوصلوله عن طريق
Pages Function بيعمل proxy لـ`/api/*` (عشان الكوكيز تبقى same-origin والرابط اللي بيتشارك يبقى pages.dev بس).


تطبيق الويب اسمه **Onion**. الفولدر والريبو اسمهم `ali-ai` وده مقصود — الاسم ده للمنتج بس.

تطبيق واحد فيه تلات حاجات:

1. **شات** بالعربي المصري على موديلات مجانية (Gemini / Groq / OpenRouter)، والكود بيختار الموديل المناسب لكل شغل لوحده.
2. **لوحة تحكم** هي الصفحة الرئيسية: الموديلات والمفاتيح (شغال/متعطل + السرعة)، الجلسات، المشاريع اللي بتعملها من الصفر، والرندرات. بتبدأ فاضية وبتتملى من شغلك انت.
3. **رندر** على GitHub Actions بنفس بايبلاين `render/` (ffmpeg + خط عربي) — ريبو public = دقايق رندر ببلاش.

مفيش أي مفتاح مدفوع، ومفيش أي خطوة محتاجة كارت.

## التشغيل محلي

```bash
cp .dev.vars.example .dev.vars     # حط مفتاح واحد على الأقل
npm run dev                         # http://localhost:8787
```

`.dev.vars` فيه المفاتيح وبس، ومتضاف في `.gitignore` — عمره ما يترفع.

مفتاح واحد كفاية: `GEMINI_API_KEY` من [AI Studio](https://aistudio.google.com/apikey) (ببلاش).
Groq و OpenRouter اختياريين؛ التطبيق بيشتغل من غيرهم وبيحاول فيهم الأول لما موجودين.

## النشر على Cloudflare (ببلاش)

```bash
# 1) الذاكرة
npx wrangler kv namespace create MEMORY
#    حط الـid اللي طلع في wrangler.jsonc مكان PLACEHOLDER

# 2) المفاتيح (secrets مش في الكود)
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY          # اختياري
npx wrangler secret put OPENROUTER_API_KEY    # اختياري

# 3) الـAPI (Workers)
npx wrangler deploy
#    هيطبع رابط زي https://ali-ai.<account>.workers.dev

# 4) الواجهة (Pages)
npx wrangler pages deploy public --project-name ali-ai
#    بعدها حط رابط الـWorker في public/config.js:
#    window.API_BASE = 'https://ali-ai.<account>.workers.dev';
#    وارفع تاني
```

الواجهة لوحدها ثابتة، والـWorker هو اللي بيكلم الموديلات و GitHub — عشان كده أي حساب جديد يتضاف بعدين على الـWorker من غير ما الواجهة تتغير.

## نشر الموقعين

```bash
# الشات (من جذر الريبو)
npx wrangler pages deploy public --project-name onion --branch main

# اللوحة (من فولدر dash)
cd dash && npx wrangler pages deploy . --project-name onion-dash --branch main
```

الـWorker:

```bash
npx wrangler deploy      # بيستخدم wrangler.jsonc اللي في الجذر
```

لو الـworkers.dev subdomain اتغير، المكان اللي بيتصلح فيه واحد: `functions/api/[[path]].js`
(وكوبيه في `dash/functions/api/[[path]].js`) — فيه ثابت `origin` باسم الـWorker.

## الرندر

`.github/workflows/render.yml` بياخد shot list كـinput، بيرندر بـ`render/bin/reel`، وبيرجّع الـMP4 والكابشن كـartifact.

عشان التطبيق يبعت للرندر، حط على الـWorker:

```bash
npx wrangler secret put GITHUB_TOKEN   # fine-grained: Actions write على الريبو ده بس
npx wrangler secret put GITHUB_REPO    # مثال: alyyibrahem/ali-ai
```

الريبو public: مفيش أي مفتاح أو محتوى شخصي جواه، والـshot list بيمشي كـinput. public = دقايق رندر بلا حدود.

## المشاريع

مفيش أي محتوى جاهز جوه التطبيق. بتكتب اسم مشروع، والتطبيق بيكتب له سكريبت وكابشن، وتقدر تعدّل كل كلمة قبل الرندر. المراحل: فكرة → سكريبت → اتعمل → اتنشر.

## الحدود الحقيقية (بصراحة)

- **الرد بيتبعت streaming**: أول توكن بيظهر على طول (Groq أسرعهم، بعدين Gemini).
- **ذاكرة بسيطة**: آخر ٢٤ رسالة في الشات + قايمة حقائق بتحفظها بنفسك بـ`/remember`. الجلسات بتتسجل في اللوحة.
- **الـAI بيغلط**: السكريبت والكابشن بيتكتبوا بسرعة، بس المراجعة عليك قبل النشر.
- **النشر على انستجرام يدوي**: مفيش API مجاني للنشر.
- **Groq و OpenRouter** محتاجين حساب عندهم بمفتاح مجاني؛ لحد ما يتحطوا، Gemini لوحده شغال. الصوت بيحتاج Groq لأنه هو اللي بيعمل Whisper، والصور بتقراها Gemini بس.
- **الحسابات**: تسجيل بالإيميل والباسورد، الباسورد متخزن كـPBKDF2 (100k، salt لكل حساب) ومش بيرجع في أي رد. كل حساب عنده مشاريعه وجلساته وملفاته لوحده.
- **اللوحة على موقع تاني**: `onion-dash.pages.dev` مشروح فوق. الشات مالوش أي طريق للوحة، و`/dashboard` على موقع الشات بيرجع 404.
- **قايمة المسجلين**: مش ظاهرة في اللوحة على طول. زر «باسورد التسجيلات» بيطلع كود لمرة واحدة (١٠ دقايق، استخدام واحد) والكود بيفتح الكارد. القايمة فيها الإيميلات وحالتها بس — مفيش باسورد ولا hash بيرجع من أي endpoint.
- **الـKV بيتأخر شوية**: بعد كتابة ممكن تقرا قيمة قديمة لثواني، فالعدّادات في اللوحة ممكن تبان قديمة أول ما تفتح.
- **حدود المجاني بتتغير**: Gemini بيدي حصة يومية مجانية، وبيتقلّل وقت الزحمة (503). الكود بيجرب موديل تاني أو provider تاني بدل ما يفشل.

## المرفقات والصوت

زر `+` جنب مربع الكتابة بيفتح أربع اختيارات:

- **صورة**: بتترفع للسيرفر وتتخزن في مساحة صاحب الحساب، وبتروح للموديل مع الرسالة. Gemini بس اللي بيقرا الصور، فالرسالة اللي فيها صورة بتبدأ عنده.
- **ملف نصي**: بيتقرا في المتصفح وبيتحط في الرسالة كبلوك كود باسم الملف (أول ٢٠ ألف حرف).
- **ملف صوتي / سجّل صوتك**: بيتحول لنص بـGroq Whisper (`whisper-large-v3-turbo`) والنص بينزل في مربع الكتابة، فبتبقى شايف اللي هيتبعت قبل ما تبعته. التسجيل من الميكروفون بـMediaRecorder.

`POST /api/attach` بياخد البايتس زي ما هي مع هيدر `x-filename`، و`POST /api/transcribe` بياخد الصوت زي ما هو. الاتنين محتاجين session، والملفات متخزنة تحت `u:<user>:file:<id>` فمفيش حساب يقدر يقرا ملف حساب تاني.

## الشكل

```
src/        الـWorker: router + providers + tools + dashboard + store + auth + admin + attach
public/     واجهة الشات (RTL عربي، غامق + أخضر نيون، لوجو البصل)
dash/       موقع اللوحة لوحده: index.html + boot.js + dashboard.js + proxy بتاعه
render/     بايبلاين الفيديو (نفس reel-studio) — ffmpeg + خط Noto Kufi
dev/        سيرفر محلي بيشغل نفس الـWorker على Node
.github/    workflow الرندر
```
