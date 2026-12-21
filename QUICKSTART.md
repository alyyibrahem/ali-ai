# QUICKSTART — ٣ دقايق

1. مفتاح مجاني: [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create key.
2.
```bash
cp .dev.vars.example .dev.vars
# افتح .dev.vars وحط المفتاح جنب GEMINI_API_KEY=
npm run dev
```
3. افتح `http://localhost:8787` — اللوحة هي الصفحة الرئيسية، وبتظهر فاضية لأنها من شغلك انت.
4. اكتب اسم مشروع في الخانة ودوس **أضف**، بعدها **سكريبت** على الصف، بعدها **كابشن**، وبعدها **افتح** لو عايز تعدّل أي كلمة.
5. عايز تشات؟ تبويب **الشات**. اكتب سؤالك أو `/script موضوع`.

الرندر محتاج الريبو على GitHub (خطوة واحدة: `GITHUB_TOKEN` + `GITHUB_REPO` على الـWorker). لحد ما تتعمل، اللوحة بتقول "مش متوصل" بصراحة ومش بتدّعي غير كده.
