# Onion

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

- **مفيش streaming** لسه: الرد بيوصل مرة واحدة. Groq أسرعهم.
- **ذاكرة بسيطة**: آخر ٢٤ رسالة في الشات + قايمة حقائق بتحفظها بنفسك بـ`/remember`. الجلسات بتتسجل في اللوحة.
- **الـAI بيغلط**: السكريبت والكابشن بيتكتبوا بسرعة، بس المراجعة عليك قبل النشر.
- **النشر على انستجرام يدوي**: مفيش API مجاني للنشر.
- **Groq و OpenRouter** محتاجين حساب عندهم بمفتاح مجاني؛ لحد ما يتحطوا، Gemini لوحده شغال.
- **حدود المجاني بتتغير**: Gemini بيدي حصة يومية مجانية، وبيتقلّل وقت الزحمة (503). الكود بيجرب موديل تاني أو provider تاني بدل ما يفشل.

## الشكل

```
src/        الـWorker: router + providers + tools + dashboard + store
public/     الواجهة (RTL عربي، غامق + دهبي)
render/     بايبلاين الفيديو (نفس reel-studio) — ffmpeg + خط Noto Kufi
dev/        سيرفر محلي بيشغل نفس الـWorker على Node
.github/    workflow الرندر
```
