# Game Jam Platform

Game Jam Platformu için yerel, ilk dikey dilim. Uygulama Next.js App Router, TypeScript, PostgreSQL ve sürüm kontrollü SQL migrations kullanan modüler bir monolittir. Bu çalışma REQ-02 ve REQ-21'in tamamlandığı veya AC-01–24'ün karşılandığı anlamına gelmez.

## Yerel kurulum

Gerekenler: Node.js 20.9 veya üzeri, pnpm 10 ve yerel PostgreSQL. PostgreSQL'de `gamejam_platform` adlı boş bir veritabanı oluşturun. Örnek bağlantı yerel parola gerektirmeyen PostgreSQL kurulumları içindir; kendi yerel bağlantınıza göre `.env.local` dosyasını düzenleyin.

```sh
createdb gamejam_platform
cp .env.example .env.local
npx pnpm@10.34.10 install
npx pnpm@10.34.10 db:migrate
npx pnpm@10.34.10 db:seed
npx pnpm@10.34.10 dev
```

Ziyaretçi listesi `http://localhost:3000/`, arşiv görünümü `http://localhost:3000/archive` adresindedir. Seed işlemi aynı sentetik etkinlikleri tekrar tekrar eklemeden günceller.

Oyun dosyaları `GAME_STORAGE_DIR` klasöründe tutulur. Ayar verilmezse `.local-private-storage/games/` kullanılır; klasör `public/`, kaynak kodu ve Git takibinin dışında özel izinlerle oluşturulur. ZIP dosyası istek akışından diske yazılır, tür/imza/ZIP yolları denetlenir ve yalnız temiz tarama sonucu yayınlanır. Gerçek tarama sağlayıcısı bu yerel kapsamda yoktur. `GAME_SCANNER_ADAPTER=synthetic_dev` yalnız sentetik test amacıyla açılabilir; üretimde kod tarafından kapatılır. Canlıya çıkmadan önce gerçek tarama, ayrı adres ve kalıcı depolama için karar gerekir.

Sosyal alan fotoğrafları ve sponsor logoları `SOCIAL_STORAGE_DIR` klasöründe tutulur (varsayılan: `.local-private-storage/social/`). Dosyalar içerik imzasıyla doğrulanır, üst veri (EXIF/GPS/cihaz bilgisi) sunucuda temizlenir, `SOCIAL_SCANNER_ADAPTER=synthetic_dev` yalnız üretim dışı testlerde açıktır ve varsayılan fail-closed çalışır.

Demo etkinliği, demo takımları, 4 kurgusal demo oyunu ve `.invalid` uzantılı demo hesapları ayrı komutla eklenir:

```sh
npm exec --yes -- pnpm@10.34.10 db:seed:demo
```

Demo hesaplarına giriş açmak için `DEMO_ACCOUNT_PASSWORD` ortam değişkenini (10–128 karakter) verin; ayarlanmazsa hesaplar girişe kapalı oluşturulur. Parolayı koda veya depoya yazmayın. Demo verisini kaldırmak için `npm exec --yes -- pnpm@10.34.10 db:seed:demo -- --kaldir` çalıştırın.

## Doğrulama

```sh
npx pnpm@10.34.10 typecheck
npx pnpm@10.34.10 build
npx pnpm@10.34.10 test:integration
```

Entegrasyon testi yerel veritabanında durum/tarih/yıl kısıtlarını, seed'in tekrarlanabilirliğini ve derlenmiş ziyaretçi sayfalarının yayın/arşiv görünürlüğünü kontrol eder.

## Güvenlik

Gerçek öğrenci bilgisi, transkript, ücret kaydı, sır, özel PDF veya tam log depoya eklenmemelidir. `.gitignore` kaynak SQL migration'larına açık istisna tanır; yerel veritabanı dökümlerini ve ortam dosyalarını dışlar. `.gitignore` güvenlik sınırı değildir; Git'e aday dosyaları ve içerik kapsamını gözden geçirin.
