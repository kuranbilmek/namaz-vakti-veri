# Kur'an Bilmek — Namaz Vakti veri paketi

Bu depo Kur'an Bilmek uygulamasının indirdiği **durağan** vakit dosyalarını üretir ve
GitHub Pages ile yayınlar. Sunucu yoktur, ücret yoktur.

- `paket-uret.mjs` — Diyanet Awqat Salah API'den bu yılın ve gelecek yılın vakitlerini çeker,
  `docs/v1/` altına yazar.
- `.github/workflows/yillik-paket.yml` — her ayın 1'inde kendiliğinden çalışır, değişiklik
  varsa kaydeder.
- Diyanet şifresi depoda DEĞİL, GitHub gizli ayarlarında durur (taahhüt gereği kimseyle
  paylaşılmaz, uygulamanın içine de konmaz).

## Kurulum (bir kez)
1. Halil Bey'in GitHub hesabıyla ücretsiz bir **Organization** açın: adı `kuranbilmek`
   (github.com → sağ üst + → New organization → Free).
2. Bu kuruluşta **public** bir depo açın: `namaz-vakti-veri`. Bu klasördeki
   `paket-uret.mjs`, `iller.json`, `BENIOKU.md` ve `docs/.nojekyll` dosyalarını yükleyin.
   **Görev dosyası:** depoda "Add file → Create new file" deyin, ad kutusuna
   `.github/workflows/yillik-paket.yml` yazın ve `github-workflows/yillik-paket.yml`
   dosyasının içeriğini yapıştırın (bilgisayarda gizli klasör yazılamadığı için ayrı duruyor).
3. Depo → Settings → Secrets and variables → Actions → New repository secret:
   - `AWQAT_EMAIL` → Diyanet API e-postası
   - `AWQAT_SIFRE` → Diyanet API şifresi
4. Depo → Settings → Pages → Source: "Deploy from a branch", Branch: `main`, klasör `/docs`.
5. Depo → Actions → "Yıllık vakit paketi" → **Run workflow** (ilk paket; ~25–40 dk sürer).

Yayın adresi: `https://kuranbilmek.github.io/namaz-vakti-veri/v1/surum.json`
(farklı bir ad seçilirse uygulamadaki `PAKET_KAYNAKLARI` güncellenmeli).

## Dosyalar
- `v1/surum.json` — `{ surum, yillar }`; uygulama günde en fazla bir kez yalnızca bunu okur.
- `v1/{yil}/genel.json` — resmî hicri ay başları ve Diyanet bölge listesi.
- `v1/{yil}/il/{ilKodu}.json` — o ildeki bölgelerin yıllık vakitleri (gün başına `HHMM`×6).

Kaynak: T.C. Diyanet İşleri Başkanlığı. Uygulamada kaynak olarak belirtilir.
