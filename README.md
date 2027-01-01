# Game Jam Platform

Game Jam Platform; etkinlik, başvuru, seçim, eğitim, takım, oyun teslimi, jüri, oylama, sonuç, sertifika, bütçe, sosyal alan ve rapor akışlarını içeren yerel bir demo uygulamasıdır. Uygulama Next.js App Router, TypeScript, PostgreSQL ve sürüm kontrollü SQL migrations kullanan modüler bir monolittir. Yerel özelliklerin bulunması REQ-01–26 veya AC-01–24'ün tamamının kabul edildiği anlamına gelmez; canlı dağıtım ve kullanıcı kabulü bu depodaki yerel çalıştırmadan ayrıdır.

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

Demo komutu çalıştırıldığı güne göre üç etkinlik ekler: başvurusu açık, yarışması süren ve tamamlanıp arşivlenmiş. Arşiv etkinliğinde takımlar, yayımlanmış oyunlar, sonuç/kazanan, sponsor ve sertifika bulunur. Kayıtlar tekrar çalıştırılabilir ve tüm adlar kurgusaldır; e-postalar `.invalid` uzantılıdır.

```sh
npm exec --yes -- pnpm@10.34.10 db:seed:demo
```

Demo hesaplarına giriş açmak için `DEMO_ACCOUNT_PASSWORD` ortam değişkenini (10–128 karakter) verin; ayarlanmazsa hesaplar girişe kapalı oluşturulur. Giriş formunda hazır demo hesap düğmelerini açmak için ayrıca `DEMO_LOGIN_ENABLED=true` verin (varsayılan kapalıdır; canlı demo sitesinde üretim modunda da bu iki ayarla açılır). Yalnız aşağıdaki yedi hesap bu yoldan girebilir; parola yalnız sunucuda ortamdan okunur. Parolayı koda veya depoya yazmayın. Demo verisini kaldırmak için `npm exec --yes -- pnpm@10.34.10 db:seed:demo -- --kaldir` çalıştırın.

### Salt okunur demo kurulumu

`DEMO_READ_ONLY=true` tüm site adreslerinde `GET`, `HEAD` ve `OPTIONS` isteklerini açık tutar. Yazma istekleri varsayılan olarak `403 DEMO_READ_ONLY` döner; yalnız hazır demo hesabıyla giriş ve çıkış açıktır. Salt okunur modda `DEMO_ACCOUNT_PASSWORD` zorunludur ve giriş ekranında yalnız yedi hazır hesap görünür. Ayar boş/atanmamışsa kapalıdır; dolu değer yalnız `true` veya `false` olabilir. Mod, derleme sırasında sabitlenmez; aynı derleme çalışma anındaki ayara göre davranır.

Kurulum sırası:

1. PostgreSQL veritabanını oluşturun. Sahip bağlantısıyla migration'ları, temel seed'i ve demo seed'ini çalıştırın. Örneğin hazırlık kabuğunda `DATABASE_URL` değerini geçici olarak sahip bağlantısına ayarlayın:

   ```sh
   npm exec --yes -- pnpm@10.34.10 install --frozen-lockfile
   npm exec --yes -- pnpm@10.34.10 db:migrate
   npm exec --yes -- pnpm@10.34.10 db:seed
   DEMO_ACCOUNT_PASSWORD='<sentetik-demo-parolası>' npm exec --yes -- pnpm@10.34.10 db:seed:demo
   ```

2. Sahip bağlantısını yalnız hazırlık için verip `gamejam_readonly` kullanıcısını oluşturun. Parola ortamdan alınır, komut bağlantı dizesini veya parolayı yazdırmaz:

   ```sh
   DATABASE_URL_OWNER='<sahip-bağlantısı>' READONLY_DATABASE_PASSWORD='<rastgele-en-az-24-karakter>' \
     node scripts/setup-readonly-role.mjs
   ```

3. Uygulama `DATABASE_URL` değerini `gamejam_readonly` bağlantısına ayarlayıp izinleri doğrulayın:

   ```sh
   DATABASE_URL='<gamejam_readonly-bağlantısı>' node scripts/setup-readonly-role.mjs --check
   ```

   Çalışan sitenin ortamında sahip bağlantısı ve `READONLY_DATABASE_PASSWORD` bulunmamalıdır. Yalnız `DATABASE_URL` salt okunur kullanıcıya bağlanır.

4. `PRIVATE_DOCUMENT_STORAGE_DIR`, `GAME_STORAGE_DIR` ve `SOCIAL_STORAGE_DIR` için ayrı klasörleri demo verisi ve dosyaları oluşturulduktan sonra yalnız okunabilir yapın. Örnek:

   ```sh
   for dir in "$PRIVATE_DOCUMENT_STORAGE_DIR" "$GAME_STORAGE_DIR" "$SOCIAL_STORAGE_DIR"; do
     find "$dir" -type d -exec chmod 0555 {} +
     find "$dir" -type f -exec chmod 0444 {} +
   done
   ```

5. Site ortamında `DEMO_READ_ONLY=true`, `DEMO_ACCOUNT_PASSWORD` ve salt okunur `DATABASE_URL` ayarlayıp uygulamayı `npm start` veya `node scripts/start-read-only-demo.mjs` ile başlatın. Bu komut içte `next start` çalıştırırken ham istek yolunu Next.js'in yol normalizasyonundan önce doğrular; bu sayede çift eğik çizgi gibi yazımlar izin listesini genişletemez. `DEMO_LOGIN_ENABLED` ayrıca gerekmez; salt okunur mod hazır hesap seçimini açar.

Rol tüm public tabloları okuyabilir. Yazma ayrıcalığı yalnız `"session"` (`INSERT`, `UPDATE`, `DELETE`), `"rateLimit"` (`INSERT`, `UPDATE`, `DELETE`), `public_action_rate_limits` (`INSERT`, `UPDATE`, `DELETE`), `audit_logs` (`INSERT`) ve `audit_logs_id_seq` (`USAGE`) içindir. Kullanıcı/hesap/profil, etkinlik tabloları, kalan tablolar ve diğer sequence'ler salt okunur kalır. Geçici tablo engeli için kurulum hedef veritabanında `PUBLIC` rolünden `TEMPORARY` iznini kaldırır. Hazırlık sahibi kullanıcısının bağlantısını uygulama çalışırken tutmayın.

| E-posta | Rol | Etkinlikler | Yapabildikleri |
| --- | --- | --- | --- |
| `demo-organizer@gamejam.invalid` | Organizatör | `demo-basvuru-acik`, `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Etkinlik, başvuru/seçim, eğitim, hakediş, takım, yarışma, oyun yayını, jüri, sonuç, belge, duyuru, sosyal alan, bütçe ve rapor yönetimi |
| `demo-instructor@gamejam.invalid` | Eğitmen | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Eğitim oturumları, yoklama ve kişisel hakediş ekranlarını görüntüleme |
| `demo-jury@gamejam.invalid` | Jüri | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Yarışması süren etkinlikte sabitlenmiş teslim oyununu değerlendirme |
| `demo-participant@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Kuzey Atölyesi takım alanı (yarışma), görev/devlog, teslim edilmiş oyun, duyuru/sosyal alan ve arşivde Atölye Kırkiki / Yankı Saati birincilik ve katılım belgesi |
| `demo-participant-2@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Fener Stüdyo takım alanı (yarışma), teslim bekleyen oyun taslağı ve arşivde Kuzey Pusula / Sessiz Fener ikincilik ve katılım belgesi |
| `demo-participant-3@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Kuzey Atölyesi takım alanı (yarışma) ve arşivde Katlama Atölyesi / Kâğıt Rota halkın favorisi ve katılım belgesi |
| `demo-applicant@gamejam.invalid` | Aday (başvurusuz) | `demo-basvuru-acik` | Henüz başvurusu yoktur; açık başvuru formunu doğrudan deneyebilir |

### Hoca demosu kurulumu

Hoca demosu, herkese açık salt okunur siteden ayrı bir Next.js sürecidir. `DEMO_TEACHER_MODE=true` hoca kapısını açar. `DEMO_READ_ONLY=true` ile birlikte başlatılamaz; iki ayarın değeri yalnız `true` veya `false` olabilir. Ayarlar boş/atanmamışsa iki mod da kapalıdır.

Kapı varsayılan olarak `127.0.0.1:3100` üzerinde dinler; `DEMO_TEACHER_HOST` ve `DEMO_TEACHER_PORT` değiştirir. Container içinde, ters vekilin ulaşabilmesi için `DEMO_TEACHER_HOST=0.0.0.0` verin ve portu internete açmayın. Next.js alt süreci her zaman yalnız `127.0.0.1:3101` üzerinde dinler (`DEMO_TEACHER_UPSTREAM_PORT`) ve kapıdan gelmeyen isteği reddeder. Sağlık kontrolü `/healthz` adresindedir: site çalışırken `200`, sıfırlama sürerken `503` döner.

`BETTER_AUTH_URL` hoca sitesinin ziyaretçinin gördüğü tam adresidir (ör. `https://hoca.example.com`). Kapı yalnız bu adrese gelen istekleri kabul eder; ters vekil `Host` başlığını değiştirmeden iletmelidir. Adres yerel denemede `http://127.0.0.1:3100` olabilir, bunun dışında HTTPS olmalıdır.

Hoca için ayrı bir PostgreSQL rolü ve veritabanı kullanın. Rol süper kullanıcı olmamalı, başka bir role üye olmamalıdır. Hedef veritabanının sahibi olmalı; ek küme düzeyi izni yalnız `CREATEDB` olmalıdır. Bu izin temiz veritabanı kopyaları oluşturup ad değişimiyle yerleştirmek için gerekir. `DATABASE_URL` çalışma sürecinde de bu role bağlanır. Veritabanı adı `gamejam_teacher_` ile başlamalıdır. Başlatma betiği hedef veritabanı yoksa oluşturur; migration, temel seed ve demo seed'i çalıştırır.

Depo dışında, yalnız bu demo verisine ayrılmış kalıcı bir dosya kökü seçin. `DEMO_TEACHER_STORAGE_ROOT` bu kökü, aşağıdaki üç ayar da doğrudan alt klasörlerini göstermelidir. `teacher-state.json` son etkinlik zamanını ve kapı oturumlarını tutar. Sıfırlama sırasında kapının oluşturduğu `reset-stage-*` ve `reset-backup-*` klasörleri ad kalıbı doğrulandıktan sonra kaldırılır.

Önce güçlü kapı parolasını ve scrypt özetini üretin. Komut parola veya özeti dosyaya yazmaz; ikisini bir kez terminalde gösterir. Özeti ayara kopyalayın, parolayı güvenli yerde saklayın:

```sh
node scripts/hash-teacher-demo-password.mjs
```

`.env.local` içine (gerçek sırları bu örnek dosyaya veya Git'e yazmadan) şu ayarları koyun. `DEMO_ACCOUNT_PASSWORD`, rol hesaplarının veritabanındaki iç parolasıdır; kapı parolasından ayrı ve 10–128 karakter olmalıdır.

```dotenv
NODE_ENV=production
DEMO_TEACHER_MODE=true
DEMO_READ_ONLY=false
DEMO_TEACHER_PASSWORD_HASH=<komutun-scrypt-ozeti>
DEMO_ACCOUNT_PASSWORD=<ayri-sentetik-rol-parolasi>
DATABASE_URL=postgresql://<hoca-rolu>@127.0.0.1:5432/gamejam_teacher_platform
BETTER_AUTH_SECRET=<en-az-32-karakterlik-sentetik-deger>
BETTER_AUTH_URL=http://127.0.0.1:3100
DEMO_TEACHER_PORT=3100
DEMO_TEACHER_UPSTREAM_PORT=3101
DEMO_TEACHER_STORAGE_ROOT=/var/lib/gamejam-teacher-demo
PRIVATE_DOCUMENT_STORAGE_DIR=/var/lib/gamejam-teacher-demo/documents
GAME_STORAGE_DIR=/var/lib/gamejam-teacher-demo/games
SOCIAL_STORAGE_DIR=/var/lib/gamejam-teacher-demo/social
DEMO_TEACHER_STATE_PATH=/var/lib/gamejam-teacher-demo/teacher-state.json
DOCUMENT_SCANNER_ADAPTER=synthetic_dev
GAME_SCANNER_ADAPTER=synthetic_dev
SOCIAL_SCANNER_ADAPTER=synthetic_dev
```

Özel kök ve alt klasörleri hoca demosuna ait olmalı, depo dışındaki kalıcı diskte tutulmalı ve süreç kullanıcısı tarafından yazılabilmelidir. Hoca modunda `synthetic_dev` üretim yasağını değiştirmez; ortak tarama politikası yalnız `DEMO_TEACHER_MODE=true` olduğunda `teacher_demo_synthetic` deneme taramasını seçer. Belge, oyun, sosyal görsel ve sponsor logosu yükleme alanlarında **“Gerçek virüs taraması yapılmaz.”** görünür. ZIP, tür, imza, boyut ve kota sınırları korunur.

Derleme herkese açık siteyle aynıdır; aynı derleme çalışma anındaki ayara göre davranır. Kapı oyun dosyasını akış halinde aktarır. Cloudflare varsa tek istek sınırı 100 MB olduğundan kullanıcıya bu boyutu aşan dosyayı yüklemeden önce küçültmesi gerektiği söylenir.

```sh
npm exec --yes -- pnpm@10.34.10 build
node scripts/start-teacher-demo.mjs
```

Kapı parolası, rol seçimi ve sıfırlama istekleri Origin denetiminden geçer. Kapı çerezi `HttpOnly`, `Secure`, `SameSite=Lax` ve `Domain` olmadan yazılır; parola özeti değişince eski çerez geçersiz olur. Deneme sınırı adres başına 15 dakikada 10, tüm adresler toplamında 200'dür. `DEMO_CLIENT_IP_HEADER` boşsa kapı doğrudan bağlantı adresini kullanır. Yalnız güvenilir ön katman bu başlığı kendisi yazıyorsa adını ayarlayın (Cloudflare Tunnel için `cf-connecting-ip`); `X-Forwarded-*` ve `X-Real-IP` kullanılmaz.

Hoca verisi kullanıldıktan sonra 30 dakika işlem olmazsa ilk hâline döner ve kapı oturumları biter; kullanılmamış temiz veri yeniden kurulmaz. Türkiye saatiyle 04.00'te, önceki 30 dakika boşsa tarihleri yenilemek için her durumda sıfırlanır. Üstteki **Demoyu sıfırla** düğmesi onaydan sonra aynı işlemi hemen başlatır; basan kişi parolayı yeniden yazmaz. Oturum en çok 12 saat sürer; yalnız açık kalan bir oyun siteyi en çok 2 saat uyanık tutar. Kapı temiz veritabanı ve klasör kopyasını önceden hazırlar; Next.js'i durdurup kopyaları ancak hepsi hazır olduğunda değiştirir. Başlangıç verisinde, katılımcının oy verme akışını yarışma bitmeden deneyebilmesi için bir takım oyunu hoca demosuna özel olarak önceden yayımlanır. Bu hazırlık yalnız hoca veritabanına uygulanır. Sıfırlama süresi kapı günlüğüne yazılır. `SIGTERM` kapıyı ve Next.js'i düzgün kapatır.

Salt okunur sitenin demo tarihlerini yayın paketi her gece güncelleyecekse zamanlayıcı aşağıdaki komutu o sitenin kendi veritabanına bağlanan hazırlık/sahip rolüyle çalıştırmalıdır. Çalışan salt okunur uygulamanın veritabanı rolü bu yazma komutu için kullanılmaz. Üç dosya ayarı da aynı salt okunur siteye ait olmalıdır. Bu adım hoca demosunun sıfırlamasından ayrıdır:

```sh
DATABASE_URL='<salt-okunur-demo-veritabani-sahip-baglantisi>' PRIVATE_DOCUMENT_STORAGE_DIR='<site-belge-klasoru>' GAME_STORAGE_DIR='<site-oyun-klasoru>' SOCIAL_STORAGE_DIR='<site-sosyal-klasoru>' npm exec --yes -- pnpm@10.34.10 db:seed:demo
```

Komut yalnız sentetik demo seed'ini çalıştırır; migration çalıştırmaz.

### Yedekleme ve geri yükleme

Yedek, PostgreSQL dökümünü ve özel belge, oyun, sosyal dosya klasörlerini tek, yalnız kullanıcı tarafından okunabilen klasöre alır. Varsayılan hedef `.local-backups/` içindedir ve Git tarafından yok sayılır. Dışarıda başka bir hedef verilebilir:

```sh
node scripts/backup.mjs [yedek-klasörü]
node scripts/restore.mjs <yedek-klasörü>
```

Her iki komut `.env.local` dosyasını okur; ortam değişkenlerinde verilen değerler önceliklidir. Çalışırken kullanılan veritabanı adını ve üç özel dosya klasörünü yazar; parola ve bağlantı dizesi yazmaz. Geri yükleme için hedef veritabanı ve `PRIVATE_DOCUMENT_STORAGE_DIR`, `GAME_STORAGE_DIR`, `SOCIAL_STORAGE_DIR` ile seçilen üç klasör boş olmalıdır. Özet uyuşmazlığında, dolu hedefte veya Git takibindeki hedefte işlem durur. Komutların çalışacağı makinede PostgreSQL 18 `pg_dump` ve `pg_restore` bulunmalıdır.

### İlgili ortam değişkenleri

- `DATABASE_URL`: uygulamanın PostgreSQL bağlantısı; salt okunur modda `gamejam_readonly` kullanıcısına bağlanır. Migration, seed, yedekleme ve geri yükleme adımlarında sahip kullanıcısının bağlantısı geçici olarak verilir.
- `DATABASE_URL_OWNER`: yalnız `scripts/setup-readonly-role.mjs` hazırlık adımında, veritabanı sahibi bağlantısı; çalışan siteye verilmez.
- `READONLY_DATABASE_PASSWORD`: yalnız salt okunur kullanıcıyı hazırlarken kullanılır; uygulama ortamına verilmez.
- `DEMO_READ_ONLY`: `true` ile salt okunur demo, `false` veya boş değerle normal yazma modu.
- `DEMO_TEACHER_MODE`: `true` ile ayrı parola kapılı, yazılabilir hoca demosu; `DEMO_READ_ONLY=true` ile birlikte açılamaz.
- `DEMO_TEACHER_PASSWORD_HASH`: kapı parolasının tuzlu scrypt özeti; `npm exec --yes -- pnpm@10.34.10 hash:teacher-demo-password` ile üret.
- `DEMO_TEACHER_HOST`, `DEMO_TEACHER_PORT`: kapının dinlediği adres (varsayılan `127.0.0.1`) ve port. `DEMO_TEACHER_UPSTREAM_PORT`: yalnız `127.0.0.1` üzerindeki Next.js alt süreci.
- `DEMO_TEACHER_STORAGE_LIMIT_MB`: hoca sitesine yüklenen bütün dosyaların toplam sınırı (varsayılan 1024 MB). Dolunca yeni yükleme `413` alır; demo sıfırlanınca yer açılır.
- `DEMO_TEACHER_STORAGE_ROOT`, `DEMO_TEACHER_STATE_PATH`: hoca sıfırlama kökü ve kalıcı etkinlik/oturum dosyası.
- `DEMO_CLIENT_IP_HEADER`: boşsa doğrudan bağlantı adresi; yalnız güvenilir ön katmanın doğruladığı özel başlık seçilebilir.
- `DEMO_TEACHER_URL`: doluysa salt okunur giriş sayfasında hoca düğmesi; HTTPS gerekir, yerelde yalnız `http://localhost` kabul edilir.
- `BETTER_AUTH_SECRET`: sentetik yerel kurulumda en az 32 karakterlik gizli değer.
- `BETTER_AUTH_URL`: yerel uygulama adresi; HTTPS üretim adresi bildirilirse HSTS açılır.
- `PRIVATE_DOCUMENT_STORAGE_DIR`, `GAME_STORAGE_DIR`, `SOCIAL_STORAGE_DIR`: üç ayrı özel dosya kökü.
- `DEMO_LOGIN_ENABLED`: isteğe bağlı; `true` ve `DEMO_ACCOUNT_PASSWORD` dolu iken giriş formunda hazır demo hesap seçimi açılır (varsayılan kapalı).
- `DEMO_ACCOUNT_PASSWORD`: isteğe bağlı, demo hesap parolası; yalnızca ortamdan sağlanır.
- `DOCUMENT_SCANNER_ADAPTER`, `GAME_SCANNER_ADAPTER`, `SOCIAL_SCANNER_ADAPTER`: sentetik testlerde `synthetic_dev`; bu adaptör üretimde kapalıdır. Hoca modu ayrı `teacher_demo_synthetic` adaptörünü kullanır.

## Doğrulama

```sh
npx pnpm@10.34.10 typecheck
npx pnpm@10.34.10 build
npx pnpm@10.34.10 test:integration
```

Entegrasyon testi yerel veritabanında durum/tarih/yıl kısıtlarını, seed'in tekrarlanabilirliğini ve derlenmiş ziyaretçi sayfalarının yayın/arşiv görünürlüğünü kontrol eder.

## Güvenlik

Gerçek öğrenci bilgisi, transkript, ücret kaydı, sır, özel PDF veya tam log depoya eklenmemelidir. `.gitignore` kaynak SQL migration'larına açık istisna tanır; yerel veritabanı dökümlerini ve ortam dosyalarını dışlar. `.gitignore` güvenlik sınırı değildir; Git'e aday dosyaları ve içerik kapsamını gözden geçirin.
