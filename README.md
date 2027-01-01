# ZipBox

Har bir hisob o‘z fayllarini yuklaydi, qidiradi, yuklab oladi va o‘chiradi. Barcha hisoblar jami **10 GB** (10 000 000 000 bayt) joydan foydalanadi. Har bir fayl uchun limit **300 MB** (300 000 000 bayt). Bir nechta fayl tanlanganda har biri alohida tekshiriladi. Fayl qolgan bo‘sh joyga sig‘ishi kerak.

Istalgan formatdagi alohida fayllarni, jumladan RAR, ZIP, 7z, hujjat, rasm, video va kengaytmasiz fayllarni yuklash mumkin. Kompyuterdagi papkani oldin ZIP yoki RAR qilib siqing va hosil bo‘lgan arxivni tanlang. Fayl nomi 150 baytdan oshmasligi va katalog yo‘lini o‘z ichiga olmasligi kerak. Server ZIP sarlavhalari va katalogini tekshiradi. Boshqa formatlar asl holida saqlanadi. Virus tekshiruvi yo‘q.

Google Drive rejimida 16 MiB dan katta fayllar bo‘laklab yuklanadi. Tezlik va qolgan vaqt taxminiy. **Pauza** joriy bo‘lak saqlangach ishlaydi. **Davom etish** tugmasini bosing yoki sahifa yopilsa, yuklash boshlanganidan keyin 24 soat ichida shu brauzer va hisobda o‘sha o‘zgarmagan faylni qayta tanlang. Brauzerning mahalliy xotirasida davom ettirish uchun identifikator saqlanadi. 30 daqiqa faollik bo‘lmasa, ajratilgan joy bo‘shatiladi. Davom ettirganda limit qayta tekshiriladi.

**Fayllarni tanlash** tugmasi yoki sudrab tashlash orqali bir nechta fayl tanlang. Ular ketma-ket yuklanadi. Ochiq sahifada katta fayl yuborilayotganda internet uzilsa, brauzer qayta onlayn bo‘lganda yuklash davom etadi. Sahifa yopilsa navbatda qolgan fayllarni qayta tanlash kerak. Oy belgisi orqali tungi rejimni yoqing.

**ZIP tarkibi** uchun fayl nomini bosing. Yuklab olmasdan arxivdagi elementlar nomi va ochilgandagi hajmini ko‘rasiz. Katalog sahifasida 50 tagacha element chiqadi. Juda katta kataloglarda 100 ming yozuv yoki 32 MiB o‘qish chegarasi bor.

**Korzinka** faylni 7 kun saqlaydi. Havolalar o‘sha zahoti bekor qilinadi. Tiklash faqat shu muddat ichida mumkin. Muddat o‘tgach server ishlayotganida soatlik tozalashda yoki hisobning fayllari ochilganda joy bo‘shaydi. **Butunlay o‘chirish** orqali darhol joy bo‘shatish mumkin.

**Yangi papka** orqali arxivlarni guruhlang. Papka tanlanganida yuklangan fayl shu papkaga o‘tadi. Papka o‘chirilsa, fayllar **Barchasi** bo‘limida qoladi. Papkalar ZipBox ichida ko‘rinadi.

**Parolli havola** orqali faylni hisobga kirmasdan yuklab olish mumkin. Kamida 8 belgili alohida parol va 1 soat, 24 soat yoki 7 kunlik muddat tanlang. Havolani yaratilgan paytda nusxalab oling, parolni alohida yuboring. Har fayl uchun bitta faol havola bor. Yangi havola eskisini bekor qiladi. Havolani muddatidan avval yopish mumkin.

## Admin panel

1. `admin` logini va `ADMIN_PASSWORD` paroli bilan kiring.
2. **Foydalanuvchilar → Yangi foydalanuvchi** tugmasini bosing.
3. 3–32 belgili login va kamida 8 belgili parol kiriting. **Hisob yaratish** tugmasini bosing. Login kichik harflarda saqlanadi.
4. Foydalanuvchiga sayt manzili, login va parolni maxfiy kanal orqali bering. U **Fayllarim → Fayllarni tanlash** orqali fayl yuklaydi va pastga yo‘nalgan o‘q orqali uni qayta oladi.

**Sozlash** oynasida shaxsiy limitni MB hisobida, hisob muddatini mahalliy vaqtda belgilang yoki hisobni bloklang. Bo‘sh maydonlar umumiy hajm va muddatsiz hisobni anglatadi. Limitni kamaytirish fayllarni o‘chirmaydi. Hisob bloklanganida yoki muddati tugaganida kirish va ulashilgan havolalar ishlamaydi.

Admin boshqa foydalanuvchilarning fayllarini panel orqali ko‘ra olmaydi. Admin hisob parolini yangilay oladi. Eski parol va sessiyalar shunda ishlamaydi. Loginni boshqa odamga qayta bermang, hisobdagi fayllar o‘sha login bilan qoladi.

Xotira sarfi grafigi eng ko‘p joy egallagan beshta hisobni ko‘rsatadi. Ustunlar eng katta sarfga nisbatan o‘lchanadi. Jadvalda har kimning oxirgi kirish vaqti va shaxsiy limitga nisbatan band joyi ko‘rinadi.

## Ixtiyoriy Telegram bildirishnomalari

1. [BotFather](https://t.me/BotFather) orqali faqat ZipBox uchun alohida bot yarating. Bot [getUpdates](https://core.telegram.org/bots/api#getupdates) ishlatadi. Boshqa xizmatga yoki webhook’ga ulangan botni ishlatmang.
2. Render’dagi web service muhitiga `TELEGRAM_BOT_TOKEN` sirini yozing va serverni qayta ishga tushiring. Tokenni Git’ga, frontendga yoki chatga yubormang.
3. Foydalanuvchi qo‘ng‘iroqcha orqali **Botni ulash** ni tanlaydi. Shaxsiy Telegram oynasida **Start** bosib, 10 daqiqa ichida saytga qaytadi va ulanishni tasdiqlaydi. Ulanishni shu oynada bekor qilish mumkin.
4. Bot fayl yuklanganda, brauzer ilgari tanilmaganda yoki joy sarfi 90% chegarasidan o‘tganda xabar beradi. Umumiy ombor chegarasi uchun ulangan admin ham ogohlantiriladi. Brauzer cookie fayllarini tozalash yangi qurilma sifatida aniqlanishi mumkin.

## Google Drive bilan ishlash

ZipBox bitta Google hisobida o‘zi yaratgan yopiq papkaga fayllar va hisob yozuvlarini (parol xeshlari bilan) saqlaydi. Saytda har kim faqat o‘z fayllarini ko‘radi. Google Drive egasi papkadagi barcha fayllarni ko‘ra oladi. Papkani ulashmang, ichidagi fayllarni qo‘lda o‘zgartirmang. Oddiy sessiyalar serverda qoladi. **Meni eslab qolish** tanlansa, sessiyani tekshirish yozuvi ham yopiq papkada saqlanadi va server uyg‘ongach 7 kunlik muddat doirasida qayta kirish talab etilmaydi.

1. [Google Cloud](https://console.cloud.google.com/apis/library/drive.googleapis.com) loyihasida Drive API’ni yoqing. [Google Auth Platform](https://console.cloud.google.com/auth/clients) orqali **Desktop app** OAuth mijozini yarating. Shaxsiy Gmail uchun **External** ni tanlang. **Testing** rejimida hisobingizni test foydalanuvchilariga qo‘shing. [Bu rejimda ruxsat 7 kunda tugaydi](https://developers.google.com/identity/protocols/oauth2#expiration). Doimiy ish uchun **Audience → In production** rejimiga o‘tgach ruxsatni yangilang.
2. Yuklangan mijoz JSON faylini loyiha ildizidagi `.zipbox/google-client.json` sifatida saqlang. `app` papkasida `npm.cmd ci` va `npm.cmd run drive:connect` buyruqlarini bajaring. Chiqqan lokal havolani shu kompyuterda oching. Faqat [drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) ruxsati so‘raladi. Qayta ulashda avvalgi `.zipbox/drive.json` saqlansa, dastur o‘sha papkani tekshiradi.
3. Sozlash vositasi tayyorlagan `.zipbox/drive.json` ichidagi bir qatorli JSON matnini Render **Web Service** uchun `ZIPBOX_DRIVE` maxfiy muhit o‘zgaruvchisiga qo‘ying. Uni statik saytga, Git’ga yoki chatga yubormang. `ADMIN_PASSWORD` uchun kuchli parol ishlating. `STORAGE_LIMIT_MB` qiymatini Drive’dagi bo‘sh joyga moslang. R2 qiymatlarini va `ZIPBOX_TEMPORARY_STORAGE` ni olib tashlang. Quyidagi Blueprint R2 uchun mo‘ljallangan.
4. Saqlash usulini o‘zgartirishdan oldin har bir foydalanuvchi o‘z fayllarini yuklab olsin. Avvalgi hisoblar va fayllar avtomatik ko‘chmaydi. O‘tishdan so‘ng kichik ZIP fayl yuklang, server qayta ishga tushgach, tizimga qayta kirib faylni tekshiring.

## Render Free’ga R2 bilan joylash

[Bepul Render serverining lokal diski](https://render.com/docs/free) qayta ishga tushganda yoki uyquga ketganda tozalanadi. Shu sababli Render’da hisoblar, parol xeshlari, sessiyalar va fayllar yopiq Cloudflare R2 omborida turadi. Lokal fayllar Render’ga avtomatik ko‘chmaydi.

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

**Vaqtinchalik sinov.** Google Drive yoki R2 ulanmagan bo‘lsa, Render’da faqat `ZIPBOX_TEMPORARY_STORAGE=true` bilan ishga tushirish mumkin. Bunda admin paroli kamida 11 belgi bo‘lsin. Server uyquga ketganda yoki qayta ishga tushganda yangi hisoblar, sessiyalar va fayllar o‘chadi. Admin paroli Render sozlamalarida qoladi.

**Tekshirish.** Saytning HTTPS manzilida sinov hisobi yarating, kichik ZIP yuklang. Xizmatni qayta ishga tushirib, o‘sha hisobda arxivni yuklab oling. `/health` server ishlayotganini bildiradi. R2 huquqlarini tekshirish uchun haqiqiy yuklash kerak.

### Kvota va ishlash tezligi

- [R2 Standard bepul kvotasi](https://developers.cloudflare.com/r2/pricing/) oyiga 10 GB-oy, 1 million A va 10 million B toifadagi so‘rov. Ular Cloudflare hisobi bo‘yicha umumiy. Kvotadan oshsa to‘lov chiqishi mumkin. Yangi xizmat uchun R2 ulashda to‘lov usuli so‘ralishi mumkin.
- `STORAGE_LIMIT_MB=10000` bitta serverdagi barcha foydalanuvchilarning fayllariga umumiy 10 GB joy ajratadi. Boshqa bucketlar, so‘rovlar va trafikni shu limit qamramaydi. Render va R2 sarfini nazorat qiling. R2 Lifecycle orqali faqat `sessions/` prefiksini 8 kundan keyin avtomatik tozalash mumkin.
- Fayllar Node orqali bo‘laklab uzatiladi. Yuklash vaqtida vaqtinchalik disk ishlatiladi. Muvaffaqiyat faqat omborga yozilgandan keyin ko‘rsatiladi. Bo‘laklanmagan yuklash uzilsa, qaytadan boshlang. Yuklab olishlar Render tashqi trafik kvotasiga kiradi.
- Render Free 15 daqiqa faollik bo‘lmasa uyquga ketadi. Keyingi ochilish [taxminan bir daqiqa](https://render.com/docs/free) olishi mumkin. Oddiy sessiya 12 soatgacha, **Meni eslab qolish** bilan 7 kungacha ishlaydi. Sayt faol ishlatilganda taxminan har 9 daqiqada yengil ulanish tekshiruvi yuboriladi. Dastlabki ochilishda server javob bermasa, sayt ulanishga avtomatik qayta urinadi.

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
