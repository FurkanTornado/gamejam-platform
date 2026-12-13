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

## Doğrulama

```sh
npx pnpm@10.34.10 typecheck
npx pnpm@10.34.10 build
npx pnpm@10.34.10 test:integration
```

Entegrasyon testi yerel veritabanında durum/tarih/yıl kısıtlarını, seed'in tekrarlanabilirliğini ve derlenmiş ziyaretçi sayfalarının yayın/arşiv görünürlüğünü kontrol eder.

## Güvenlik

Gerçek öğrenci bilgisi, transkript, ücret kaydı, sır, özel PDF veya tam log depoya eklenmemelidir. `.gitignore` kaynak SQL migration'larına açık istisna tanır; yerel veritabanı dökümlerini ve ortam dosyalarını dışlar. `.gitignore` güvenlik sınırı değildir; Git'e aday dosyaları ve içerik kapsamını gözden geçirin.
