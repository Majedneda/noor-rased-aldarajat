# راصد درجات مادة المهارات الرقمية للمرحلة الابتدائية

إضافة لمتصفح Chrome تعمل في صفحة «إدخال درجات الطلاب» بنظام نور (`noor.moe.gov.sa`). يرفع المعلم ملف إكسل، ويحدد عمود رقم الهوية وعمودَي الدرجتين (/40 و/60)، فتطابق الإضافة الطلاب برقم الهوية وترصد القيم في الخانات. **لا تضغط «حفظ» نيابةً عن المعلم**، ولا ترسل أي بيانات إلى أي خادم.

> أداة مستقلة من تطوير معلم، وليست تابعة لوزارة التعليم.

**التثبيت للمعلمين:** من سوق Chrome الإلكتروني: <https://chromewebstore.google.com/detail/mnijlookabkpfkbalngechodkdfjdmoi>
**سياسة الخصوصية:** <https://sites.google.com/view/rased-aldarajat-privacy>

## بنية المستودع

| المسار | المحتوى |
|---|---|
| `extension/` | شيفرة الإضافة (MV3): `manifest.json` و`content.js` و`background.js` ومكتبة SheetJS مضمّنة محلياً |
| `tests/` | اختبار شامل بـ jsdom على نسخة مبسطة من صفحة نور ببيانات وهمية |
| `scripts/build.sh` | يبني `dist/noor-rased-<version>.zip` الجاهز للسوق |
| `store/` | نصوص صفحة السوق وسياسة الخصوصية ولقطات الشاشة |
| `.github/workflows/` | الاختبار الآلي، وبناء الإصدارات، والنشر الاختياري إلى السوق |

## التطوير

```bash
npm install
npm run check   # فحص صياغة الشيفرة
npm test        # الاختبارات
npm run build   # ينتج dist/noor-rased-<version>.zip
```

للتجربة المحلية: افتح `chrome://extensions` ← فعّل «وضع المطوّر» ← «تحميل إضافة غير مضغوطة» ← اختر مجلد `extension/`.

## إصدار تحديث (الدورة المعتادة)

1. عدّل الشيفرة داخل `extension/` وشغّل `npm test`.
2. ارفع رقم `version` في `extension/manifest.json` (ويُستحسن في `package.json`) وسجّل التغيير في `CHANGELOG.md`.
3. ادفع التعديل إلى `main` ثم أنشئ وسماً مطابقاً للإصدار:
   ```bash
   git tag v1.0.4 && git push origin v1.0.4
   ```
   يبني GitHub Actions الزيب ويرفقه في صفحة **Releases** بعد نجاح الاختبارات وتطابق الوسم مع `manifest.json`.
4. النشر في السوق، بإحدى طريقتين:
   - **يدوي (الأبسط):** نزّل الزيب من Releases ← لوحة المطوّرين ← الحزمة ← «تحميل حزمة جديدة» ← «إرسال للمراجعة».
   - **آلي (اختياري):** شغّل workflow «Publish to Chrome Web Store» بعد إضافة الأسرار الأربعة (أدناه).

> كل تحديث يمرّ بمراجعة جوجل، ولا يمكن رفع إصدار جديد وإصدار سابق قيد المراجعة.

## إعداد النشر الآلي (مرة واحدة)

1. في Google Cloud Console أنشئ مشروعاً وفعّل **Chrome Web Store API**، ثم أنشئ بيانات OAuth.
2. احصل على `refresh token` باتباع الدليل الرسمي: <https://developer.chrome.com/docs/webstore/using-api>
3. أضف في المستودع: *Settings ← Secrets and variables ← Actions* الأسرار:
   `CWS_EXTENSION_ID` (القيمة `mnijlookabkpfkbalngechodkdfjdmoi`) و`CWS_CLIENT_ID` و`CWS_CLIENT_SECRET` و`CWS_REFRESH_TOKEN`.
4. لا تضع هذه القيم في الشيفرة أو في المحادثات أو في ملفات المستودع أبداً.

## الأمان والخصوصية
- الإضافة تعمل محلياً بالكامل ولا ترسل أي بيانات.
- الصلاحيات: `storage` و`scripting` وإذن المضيف لصفحة نور فقط.
- بيانات الملف تُخزَّن مؤقتاً في المتصفح 12 ساعة ثم تُمسح، ويمكن مسحها فوراً بزر في اللوحة.
- لا ترفع إلى المستودع أي ملف يحوي بيانات طلاب حقيقية (أرقام هوية أو درجات). الاختبارات تستخدم بيانات وهمية فقط.

## الرخصة
MIT. مكتبة SheetJS (Apache-2.0) مضمّنة في `extension/lib/`.
