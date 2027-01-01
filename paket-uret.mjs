// Kur'an Bilmek — Namaz Vakti yıllık veri paketi üretici
//
// GitHub Actions'ta ayda bir çalışır (bkz. .github/workflows/yillik-paket.yml).
// Diyanet Awqat Salah API'den bu yılın ve gelecek yılın vakitlerini çeker, uygulamanın
// indirdiği durağan dosyaları docs/v1/ altına yazar. GitHub Pages bu klasörü yayınlar.
//
// Diyanet şifresi bu dosyada DEĞİL: GitHub → Settings → Secrets → AWQAT_EMAIL, AWQAT_SIFRE.
// Kota: her bölge için yılda 1 istek × 2 yıl = ayda 2 istek (sınır: bölge başına ayda 10).
//
// Yerelde deneme:  AWQAT_EMAIL=... AWQAT_SIFRE=... node paket-uret.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const API = 'https://awqatsalah.diyanet.gov.tr';
const CIKTI = new URL('./docs/v1/', import.meta.url);
const BEKLEME_MS = Number(process.env.BEKLEME_MS || 400); // Diyanet sunucusunu yormamak için
const VAKIT_ALANLARI = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const sade = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (h) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[h])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

// ───────────── oturum (45 dk'lık token; süresi dolunca yenilenir) ─────────────
let token = null;
let yenileme = null;
let tokenZamani = 0;

async function girisYap() {
  const y = await fetch(`${API}/Auth/Login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: process.env.AWQAT_EMAIL, password: process.env.AWQAT_SIFRE }),
  });
  const j = await y.json();
  if (!j.success) throw new Error(`Giriş başarısız: ${j.message}`);
  token = j.data.accessToken;
  yenileme = j.data.refreshToken;
  tokenZamani = Date.now();
}

async function tokenTazele() {
  if (Date.now() - tokenZamani < 35 * 60 * 1000) return;
  try {
    const y = await fetch(`${API}/Auth/RefreshToken/${yenileme}`, { headers: { Accept: 'application/json' } });
    const j = await y.json();
    if (!j.success) throw new Error(j.message);
    token = j.data.accessToken;
    yenileme = j.data.refreshToken;
    tokenZamani = Date.now();
  } catch {
    await girisYap();
  }
}

// Diyanet sunucusu ara sıra birkaç dakikalığına 502 veriyor ya da yanıt vermiyor (1 Ocak 2027 görevi böyle durdu).
// Geçici hatada artan aralıklarla yeniden denenir; toplam bekleme sınırlıdır ki görev süresi aşılmasın.
const GECICI_BEKLEME_MS = (process.env.GECICI_BEKLEME_MS || '5000,20000,60000,180000,300000').split(',').map(Number);
let kalanGeciciBekleme = Number(process.env.TOPLAM_GECICI_BEKLEME_MS || 30 * 60 * 1000);

async function geciciBekle(sira, neden) {
  const ms = GECICI_BEKLEME_MS[sira];
  if (ms === undefined || ms > kalanGeciciBekleme) return false;
  kalanGeciciBekleme -= ms;
  console.warn(`Geçici hata (${neden}), ${ms / 1000} sn sonra yeniden denenecek`);
  await bekle(ms);
  return true;
}

async function api(yol, govde) {
  let gecici = 0;
  for (let deneme = 1; deneme <= 3; ) {
    let y;
    let metin;
    try {
      await tokenTazele();
      y = await fetch(`${API}${yol}`, {
        method: govde ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: govde ? JSON.stringify(govde) : undefined,
        signal: AbortSignal.timeout(60000),
      });
      metin = await y.text();
    } catch (e) {
      if (await geciciBekle(gecici++, `${yol}: ${e.message}`)) continue;
      throw e;
    }
    await bekle(BEKLEME_MS);
    if (y.status === 401) {
      await girisYap();
      deneme++;
      continue;
    }
    let j;
    try {
      j = JSON.parse(metin);
    } catch {
      if (y.status >= 500 && (await geciciBekle(gecici++, `${yol}: HTTP ${y.status}`))) continue;
      throw new Error(`${yol}: JSON değil (${y.status}) ${metin.slice(0, 120)}`);
    }
    if (j.success) return j.data;
    if (deneme === 3) throw new Error(`${yol}: ${j.message}`);
    await bekle(3000 * deneme);
    deneme++;
  }
  return null;
}

// ───────────── yardımcılar ─────────────
const hhmm = (s) => String(s).replace(':', '').padStart(4, '0').slice(0, 4);
function gunAnahtari(g) {
  const [gg, aa, yy] = g.gregorianDateShort.split('.');
  return `${yy}-${aa.padStart(2, '0')}-${gg.padStart(2, '0')}`;
}
async function jsonYaz(yol, veri) {
  const tam = new URL(yol, CIKTI);
  await mkdir(new URL('.', tam), { recursive: true });
  await writeFile(tam, JSON.stringify(veri));
}
async function jsonOku(yol) {
  try {
    return JSON.parse(await readFile(new URL(yol, CIKTI), 'utf8'));
  } catch {
    return null;
  }
}
const ozet = (v) => createHash('sha1').update(JSON.stringify(v)).digest('hex');

// ───────────── ana akış ─────────────
async function main() {
  if (!process.env.AWQAT_EMAIL || !process.env.AWQAT_SIFRE) throw new Error('AWQAT_EMAIL / AWQAT_SIFRE tanımlı değil');
  for (let sira = 0; ; sira++) {
    try {
      await girisYap();
      break;
    } catch (e) {
      // Şifre yanlışsa (Diyanet'in kendi yanıtı) yineleme yok; yalnızca sunucuya ulaşılamadığında denenir
      if (/^Giriş başarısız/.test(e.message) || !(await geciciBekle(sira, `giriş: ${e.message}`))) throw e;
    }
  }
  const iller = JSON.parse(await readFile(new URL('./iller.json', import.meta.url), 'utf8')); // [[kod, ad]]
  const ilKodu = new Map(iller.map(([kod, ad]) => [sade(ad), kod]));

  // 1) Bölge listesi: Türkiye → iller → bölgeler
  const ulkeler = await api('/api/Place/Countries');
  const turkiye = ulkeler.find((u) => /^turkiye$|^turkey$/.test(sade(u.name)));
  if (!turkiye) throw new Error('Türkiye ülke kaydı bulunamadı');
  const iller2 = await api(`/api/Place/States/${turkiye.id}`);
  const bolgeler = []; // [diyanetId, ilKod, ad]
  for (const il of iller2) {
    const kod = ilKodu.get(sade(il.name));
    if (!kod) {
      console.warn(`İl eşleşmedi: ${il.name}`);
      continue;
    }
    for (const b of await api(`/api/Place/Cities/${il.id}`)) bolgeler.push([b.id, kod, b.name]);
  }
  console.log(`${iller2.length} il, ${bolgeler.length} bölge`);

  const buYil = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric' }).format(new Date()));
  const yillar = [buYil, buYil + 1];
  const eskiSurum = (await jsonOku('surum.json')) || { surum: 0, yillar: [] };
  // Değişiklik kontrol listesi ayrı dosyada (uygulamanın her gün okuduğu surum.json küçük kalsın)
  const ozetler = { ...((await jsonOku('ozetler.json')) || eskiSurum.ozetler || {}) };
  let degisti = false;
  const hazirYillar = [];

  for (const yil of yillar) {
    const ilDosyalari = {}; // ilKod → { [id]: metin }
    const hicri = new Map();
    let eksik = 0;
    for (const [id, kod, ad] of bolgeler) {
      let gunler;
      try {
        gunler = await api('/api/PrayerTime/DateRange', {
          cityId: id,
          startDate: `${yil}-01-01T00:00:00`,
          endDate: `${yil}-12-31T00:00:00`,
        });
      } catch (e) {
        console.warn(`${yil} ${ad} (${id}): ${e.message}`);
        eksik++;
        continue;
      }
      if (!gunler || gunler.length < 365) {
        eksik++;
        continue;
      }
      gunler.sort((a, b) => (gunAnahtari(a) < gunAnahtari(b) ? -1 : 1));
      if (gunAnahtari(gunler[0]) !== `${yil}-01-01`) {
        eksik++;
        continue;
      }
      (ilDosyalari[kod] ||= {})[id] = gunler.map((g) => VAKIT_ALANLARI.map((a) => hhmm(g[a])).join('')).join('');
      // Resmî hicri ay başları (bütün Türkiye'de aynı; ilk bölgeden alınır)
      if (!hicri.size) {
        for (const g of gunler) {
          const [hg, ha, hy] = String(g.hijriDateShort).split('.').map(Number);
          if (hg === 1) hicri.set(`${hy}-${ha}`, [hy, ha, gunAnahtari(g)]);
        }
      }
    }
    // Bölgelerin çoğu gelmediyse (yıl henüz yayımlanmadı ya da kota) bu yılı yayınlama
    if (eksik > bolgeler.length * 0.1) {
      console.warn(`${yil}: ${eksik}/${bolgeler.length} bölge eksik → yayınlanmadı`);
      continue;
    }
    hazirYillar.push(yil);
    const genel = { yil, hicriAyBaslari: [...hicri.values()], bolgeler };
    for (const [yol, veri] of [
      [`${yil}/genel.json`, genel],
      ...Object.entries(ilDosyalari).map(([kod, vakitler]) => [`${yil}/il/${kod}.json`, { yil, ilKod: kod, bas: `${yil}-01-01`, vakitler }]),
    ]) {
      const o = ozet(veri);
      if (ozetler[yol] === o) continue;
      ozetler[yol] = o;
      degisti = true;
      await jsonYaz(yol, veri);
    }
  }

  const yeniYillar = [...new Set([...(eskiSurum.yillar || []), ...hazirYillar])].filter((y) => y >= buYil - 1).sort();
  if (degisti || String(yeniYillar) !== String(eskiSurum.yillar)) {
    const surum = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
    await jsonYaz('surum.json', { surum, yillar: yeniYillar, olusturma: new Date().toISOString(), kaynak: 'T.C. Diyanet İşleri Başkanlığı (Awqat Salah API)' });
    await jsonYaz('ozetler.json', ozetler);
    console.log(`Yeni sürüm: ${surum}, yıllar: ${yeniYillar.join(', ')}`);
  } else if (eskiSurum.ozetler) {
    // Eski biçim: sürüm numarası değişmeden kontrol listesi ayrı dosyaya taşınır
    const { ozetler: _, ...sade } = eskiSurum;
    await jsonYaz('surum.json', sade);
    await jsonYaz('ozetler.json', ozetler);
    console.log('surum.json küçültüldü (sürüm aynı).');
  } else {
    console.log('Değişiklik yok.');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
