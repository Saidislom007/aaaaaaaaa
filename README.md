# ZipBox

Har bir hisob o‘z ZIP fayllarini yuklaydi, qidiradi, yuklab oladi va o‘chiradi. Bitta arxiv hajmi ko‘pi bilan **100 MB** (100 000 000 bayt). Server hajm, kengaytma, ZIP sarlavhalari va katalogini tekshiradi. Arxivlar ochilmaydi. Virus tekshiruvi va arxiv ichidagi fayllar yaxlitligi tekshiruvi yo‘q.

## Admin panel

1. `admin` logini va `ADMIN_PASSWORD` paroli bilan kiring.
2. **Foydalanuvchilar → Yangi foydalanuvchi** tugmasini bosing.
3. 3–32 belgili login va kamida 8 belgili parol kiriting. **Hisob yaratish** tugmasini bosing. Login kichik harflarda saqlanadi.
4. Foydalanuvchiga sayt manzili, login va parolni maxfiy kanal orqali bering. U **Fayllarim → Fayl tanlash** orqali ZIP yuklaydi va pastga yo‘nalgan o‘q orqali uni qayta oladi.

Admin boshqa foydalanuvchilarning fayllarini panel orqali ko‘ra olmaydi. Admin hisob parolini yangilay oladi. Eski parol va sessiyalar shunda ishlamaydi. Loginni boshqa odamga qayta bermang, hisobdagi arxivlar o‘sha login bilan qoladi.

## Render Free’ga joylash

[Bepul Render serverining lokal diski](https://render.com/docs/free) qayta ishga tushganda yoki uyquga ketganda tozalanadi. Shu sababli Render’da hisoblar, parol xeshlari, sessiyalar va ZIP fayllar yopiq Cloudflare R2 omborida turadi. Lokal fayllar Render’ga avtomatik ko‘chmaydi.

1. Cloudflare’da [R2 Standard bucket yarating](https://developers.cloudflare.com/r2/get-started/s3/). Faqat shu loyiha uchun yangi bucket ishlating. Public Access o‘chirilgan bo‘lsin. CORS kerak emas.
2. R2 boshqaruvidagi **Manage API Tokens** bo‘limida faqat shu bucket uchun **Object Read & Write** huquqiga ega token yarating. S3 endpoint va ikkala kalitni oling.
3. Kodni yopiq Git repozitoriyga joylang. `.env` va `.zipbox/` papkasini yubormang. Oldingi `app/public/tdata2.rar` fayli eski Git tarixida bor. Yangi sayt uni tarqatmaydi. Agar arxiv maxfiy bo‘lsa, toza, yopiq repozitoriyga faqat kerakli kodni ko‘chiring va avval ochiq bo‘lgan ma’lumotlarni almashtiring.
4. [Render Dashboard](https://dashboard.render.com/) orqali **New → Blueprint** ni tanlang. Repozitoriyni ulang. Ildizdagi [render.yaml](render.yaml) bitta bepul Node web xizmatini sozlaydi. Quyidagi beshta qiymatni Render’da kiriting.

| O‘zgaruvchi | Qiymat |
| --- | --- |
| `ADMIN_PASSWORD` | Yangi kuchli admin paroli, kamida 12 belgi |
| `R2_ENDPOINT` | S3 endpoint, masalan `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Oxiriga bucket nomini yozmang |
| `R2_BUCKET` | Bucket nomi |
| `R2_ACCESS_KEY_ID` | R2 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | R2 Secret Access Key |

Render’da qo‘lda sozlash uchun **Web Service**, **Node**, **Free**, Root Directory `app`, Build Command `npm ci --include=dev && npm run build`, Start Command `npm start`, Health Check Path `/health`, `NODE_VERSION=24`, `NODE_ENV=production` ni kiriting. Render `PORT` ni beradi. Agar domen alohida Static Site xizmatida qolsa, `/api/*` so‘rovlarini Web Service manzilidagi `/api/*` ga Rewrite qiling.

**Vaqtinchalik sinov.** R2 ulanmagan bo‘lsa, Render’da faqat `ZIPBOX_TEMPORARY_STORAGE=true` bilan ishga tushirish mumkin. Bunda admin paroli kamida 11 belgi bo‘lsin. Server uyquga ketganda yoki qayta ishga tushganda yangi hisoblar, sessiyalar va fayllar o‘chadi. Admin paroli Render sozlamalarida qoladi. Doimiy saqlash uchun avval fayllarni yuklab oling, keyin yuqoridagi R2 qiymatlarini kiriting, kamida 12 belgili admin paroli qo‘ying va vaqtinchalik rejimni o‘chiring. Ma’lumotlar avtomatik ko‘chmaydi.

**Tekshirish.** Saytning HTTPS manzilida sinov hisobi yarating, kichik ZIP yuklang. Xizmatni qayta ishga tushirib, o‘sha hisobda arxivni yuklab oling. `/health` server ishlayotganini bildiradi. R2 huquqlarini tekshirish uchun haqiqiy yuklash kerak.

### Kvota va ishlash tezligi

- [R2 Standard bepul kvotasi](https://developers.cloudflare.com/r2/pricing/) oyiga 10 GB-oy, 1 million A va 10 million B toifadagi so‘rov. Ular Cloudflare hisobi bo‘yicha umumiy. Kvotadan oshsa to‘lov chiqishi mumkin. Yangi xizmat uchun R2 ulashda to‘lov usuli so‘ralishi mumkin.
- `STORAGE_LIMIT_MB=9000` bitta serverdagi barcha foydalanuvchilarning ZIP fayllariga umumiy 9 GB joy ajratadi. Boshqa bucketlar, so‘rovlar va trafikni shu limit qamramaydi. Render va R2 sarfini nazorat qiling. R2 Lifecycle orqali faqat `sessions/` prefiksini 8 kundan keyin avtomatik tozalash mumkin.
- Fayllar Node orqali bo‘laklab uzatiladi. Yuklash vaqtida vaqtinchalik disk ishlatiladi. Muvaffaqiyat faqat omborga yozilgandan keyin ko‘rsatiladi. Uzilgan yuklashni qaytadan boshlang. Yuklab olishlar Render tashqi trafik kvotasiga kiradi.
- Render Free 15 daqiqa faollik bo‘lmasa uyquga ketadi. Keyingi ochilish [taxminan bir daqiqa](https://render.com/docs/free) olishi mumkin. Oddiy sessiya 12 soatgacha, **Meni eslab qolish** bilan 7 kungacha ishlaydi. Server qayta ishga tushganda admin qayta kiradi.

## Lokal ishga tushirish

Node.js 24 bilan loyiha ildizidan quyidagilarni bajaring.

```powershell
Set-Location app
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`app/.env` ichida `ADMIN_PASSWORD` qiymatini belgilang. Lokal disk bilan ishlaganda parol kamida 11 belgidan, R2 ishlatilganda kamida 12 belgidan iborat bo‘lsin. Lokal rejim uchun R2 qatorlarini bo‘sh qoldiring. So‘ng `npm.cmd run dev` ni bajaring va [ZipBox](http://127.0.0.1:5173) ni oching. Ma’lumotlar loyiha ildizidagi `.zipbox/` ichida saqlanadi. Lokal server faqat shu kompyuterdan ochiladi.

```powershell
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd start
```

`npm start` va `npm run dev` bir portdan foydalanadi. Birini to‘xtatib, keyingisini ishga tushiring.
