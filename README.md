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

| E-posta | Rol | Etkinlikler | Yapabildikleri |
| --- | --- | --- | --- |
| `demo-organizer@gamejam.invalid` | Organizatör | `demo-basvuru-acik`, `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Etkinlik, başvuru/seçim, eğitim, hakediş, takım, yarışma, oyun yayını, jüri, sonuç, belge, duyuru, sosyal alan, bütçe ve rapor yönetimi |
| `demo-instructor@gamejam.invalid` | Eğitmen | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Eğitim oturumları, yoklama ve kişisel hakediş ekranlarını görüntüleme |
| `demo-jury@gamejam.invalid` | Jüri | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Yarışması süren etkinlikte sabitlenmiş teslim oyununu değerlendirme |
| `demo-participant@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Kuzey Atölyesi takım alanı (yarışma), görev/devlog, teslim edilmiş oyun, duyuru/sosyal alan ve arşivde Atölye Kırkiki / Yankı Saati birincilik ve katılım belgesi |
| `demo-participant-2@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Fener Stüdyo takım alanı (yarışma), teslim bekleyen oyun taslağı ve arşivde Kuzey Pusula / Sessiz Fener ikincilik ve katılım belgesi |
| `demo-participant-3@gamejam.invalid` | Katılımcı | `demo-yarismasi-suruyor`, `demo-game-jam-arsiv` | Kuzey Atölyesi takım alanı (yarışma) ve arşivde Katlama Atölyesi / Kâğıt Rota halkın favorisi ve katılım belgesi |
| `demo-applicant@gamejam.invalid` | Aday (başvurusuz) | `demo-basvuru-acik` | Henüz başvurusu yoktur; açık başvuru formunu doğrudan deneyebilir |

### Yedekleme ve geri yükleme

Yedek, PostgreSQL dökümünü ve özel belge, oyun, sosyal dosya klasörlerini tek, yalnız kullanıcı tarafından okunabilen klasöre alır. Varsayılan hedef `.local-backups/` içindedir ve Git tarafından yok sayılır. Dışarıda başka bir hedef verilebilir:

```sh
node scripts/backup.mjs [yedek-klasörü]
node scripts/restore.mjs <yedek-klasörü>
```

Her iki komut `.env.local` dosyasını okur; ortam değişkenlerinde verilen değerler önceliklidir. Çalışırken kullanılan veritabanı adını ve üç özel dosya klasörünü yazar; parola ve bağlantı dizesi yazmaz. Geri yükleme için hedef veritabanı ve `PRIVATE_DOCUMENT_STORAGE_DIR`, `GAME_STORAGE_DIR`, `SOCIAL_STORAGE_DIR` ile seçilen üç klasör boş olmalıdır. Özet uyuşmazlığında, dolu hedefte veya Git takibindeki hedefte işlem durur. Komutların çalışacağı makinede PostgreSQL 18 `pg_dump` ve `pg_restore` bulunmalıdır.

### İlgili ortam değişkenleri

- `DATABASE_URL`: PostgreSQL bağlantısı; migration, seed, yedekleme ve geri yükleme için gerekir.
- `BETTER_AUTH_SECRET`: sentetik yerel kurulumda en az 32 karakterlik gizli değer.
- `BETTER_AUTH_URL`: yerel uygulama adresi; HTTPS üretim adresi bildirilirse HSTS açılır.
- `PRIVATE_DOCUMENT_STORAGE_DIR`, `GAME_STORAGE_DIR`, `SOCIAL_STORAGE_DIR`: üç ayrı özel dosya kökü.
- `DEMO_LOGIN_ENABLED`: isteğe bağlı; `true` ve `DEMO_ACCOUNT_PASSWORD` dolu iken giriş formunda hazır demo hesap seçimi açılır (varsayılan kapalı).
- `DEMO_ACCOUNT_PASSWORD`: isteğe bağlı, demo hesap parolası; yalnızca ortamdan sağlanır.
- `GAME_SCANNER_ADAPTER`, `SOCIAL_SCANNER_ADAPTER`: sentetik testlerde `synthetic_dev`; üretimde kapalıdır.

## Doğrulama

```sh
npx pnpm@10.34.10 typecheck
npx pnpm@10.34.10 build
npx pnpm@10.34.10 test:integration
```

Entegrasyon testi yerel veritabanında durum/tarih/yıl kısıtlarını, seed'in tekrarlanabilirliğini ve derlenmiş ziyaretçi sayfalarının yayın/arşiv görünürlüğünü kontrol eder.

## Güvenlik

Gerçek öğrenci bilgisi, transkript, ücret kaydı, sır, özel PDF veya tam log depoya eklenmemelidir. `.gitignore` kaynak SQL migration'larına açık istisna tanır; yerel veritabanı dökümlerini ve ortam dosyalarını dışlar. `.gitignore` güvenlik sınırı değildir; Git'e aday dosyaları ve içerik kapsamını gözden geçirin.
