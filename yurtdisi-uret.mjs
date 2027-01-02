// Kur'an Bilmek — YURT DIŞI vakit paketi üretici (Türkiye paketinden bağımsız: docs/v1/ klasörüne DOKUNMAZ)
//
// Çıktı (docs/yd/v1/):
//   surum.json        { surum, yillar, ulkeler: [[kod, {tr,en,de}, şehirSayısı]] }
//   yerler.json       { surum, dilimler: [IANA], yerler: [[id, ülkeKodu, ad, bölge, enlem, boylam, dilimSırası]] }
//   {yil}/{id}.json   { yil, id, bas, dilim, vakitler: 'HHMM×6 her gün art arda' }   (~9 KB, kullanıcı yalnız kendi şehrini indirir)
// yurtdisi-durum.json: kalınan yer. Süre biterse ya da kota dolarsa görev durur, sonraki çalışmada devam eder.
//
// Yeni ülke eklemek için ULKELER'e satır eklemek yeter; uygulama güncellemesi gerekmez.
// Her şehir için yılda 1–2 vakit isteği yapılır (çok saat dilimli ülkelerde bir kez de şehir ayrıntısı).
// Deneme: DENEME=1 → birkaç şehir okunur, hiçbir dosya yazılmaz, sonuç iş özetine basılır.
import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { yeriBul, dilimeCevir } from './yer-hesabi.mjs';

const API = 'https://awqatsalah.diyanet.gov.tr';
const CIKTI = new URL('./docs/yd/v1/', import.meta.url);
const DURUM = new URL('./yurtdisi-durum.json', import.meta.url);
const DENEME = process.env.DENEME === '1' || process.env.DENEME === 'true';
const BEKLEME_MS = Number(process.env.BEKLEME_MS || 400);
const SURE_SINIRI_MS = Number(process.env.SURE_DK || 280) * 60000;
const GECICI_MS = (process.env.GECICI_BEKLEME_MS || '5000,20000,60000,180000').split(',').map(Number);
const LISTE_OMRU_GUN = 25;
const ALANLAR = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

// [kod, Diyanet listesindeki adı (sade), adlar, olası saat dilimleri (doğrusu vakitlerden seçilir)]
export const ULKELER = [
  ['DE', ['almanya', 'germany'], { tr: 'Almanya', en: 'Germany', de: 'Deutschland' }, ['Europe/Berlin']],
  ['AT', ['avusturya', 'austria'], { tr: 'Avusturya', en: 'Austria', de: 'Österreich' }, ['Europe/Vienna']],
  ['NL', ['hollanda', 'netherlands'], { tr: 'Hollanda', en: 'Netherlands', de: 'Niederlande' }, ['Europe/Amsterdam']],
  ['BE', ['belcika', 'belgium'], { tr: 'Belçika', en: 'Belgium', de: 'Belgien' }, ['Europe/Brussels']],
  ['FR', ['fransa', 'france'], { tr: 'Fransa', en: 'France', de: 'Frankreich' }, ['Europe/Paris']],
  ['CH', ['isvicre', 'switzerland'], { tr: 'İsviçre', en: 'Switzerland', de: 'Schweiz' }, ['Europe/Zurich']],
  ['GB', ['ingiltere', 'birlesikkrallik', 'unitedkingdom', 'england'], { tr: 'İngiltere', en: 'United Kingdom', de: 'Vereinigtes Königreich' }, ['Europe/London']],
  ['US', ['abd', 'amerika', 'amerikabirlesikdevletleri', 'usa', 'unitedstates', 'unitedstatesofamerica'], { tr: 'ABD', en: 'United States', de: 'USA' },
    ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu']],
  ['CA', ['kanada', 'canada'], { tr: 'Kanada', en: 'Canada', de: 'Kanada' },
    // Sabit farklı dilimler önce: 2026'da yaz saatini kalıcı yapan eyaletler (Alberta → Regina −6, British Columbia →
    // Whitehorse −7) eski telefonlarda da doğru görünsün; oralarda Edmonton/Vancouver'ın yeni kuralı bilinmez.
    ['America/Toronto', 'America/Regina', 'America/Whitehorse', 'America/Panama', 'America/Winnipeg', 'America/Edmonton', 'America/Vancouver', 'America/Halifax', 'America/St_Johns']],
  ['AU', ['avustralya', 'australia'], { tr: 'Avustralya', en: 'Australia', de: 'Australien' },
    ['Australia/Sydney', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Darwin', 'Australia/Perth']],
  ['SE', ['isvec', 'sweden'], { tr: 'İsveç', en: 'Sweden', de: 'Schweden' }, ['Europe/Stockholm']],
  ['DK', ['danimarka', 'denmark'], { tr: 'Danimarka', en: 'Denmark', de: 'Dänemark' }, ['Europe/Copenhagen']],
  ['NO', ['norvec', 'norway'], { tr: 'Norveç', en: 'Norway', de: 'Norwegen' }, ['Europe/Oslo']],
  ['CY', ['kktc', 'kuzeykibris', 'kuzeykibristurkcumhuriyeti', 'kibris'], { tr: 'KKTC', en: 'Northern Cyprus', de: 'Nordzypern' }, ['Asia/Famagusta', 'Europe/Istanbul']],
  ['BG', ['bulgaristan', 'bulgaria'], { tr: 'Bulgaristan', en: 'Bulgaria', de: 'Bulgarien' }, ['Europe/Sofia']],
  ['GR', ['yunanistan', 'greece'], { tr: 'Yunanistan', en: 'Greece', de: 'Griechenland' }, ['Europe/Athens']],
  ['AZ', ['azerbaycan', 'azerbaijan'], { tr: 'Azerbaycan', en: 'Azerbaijan', de: 'Aserbaidschan' }, ['Asia/Baku']],
];
// Diyanet'in saat dilimi kuralı güncel olmayan bölgeler: anlar doğru, yazılan saat yanlış → gerçek dilime çevrilir.
// Manitoba 1 Kasım 2026'dan beri yıl boyu UTC−5 (tzdata 2026e); Diyanet yazın −4 uyguluyor.
// Kimlikle yazılanlar: Diyanet'in yanlış dilime koyduğu tek tek şehirler (komşularıyla karşılaştırılarak bulundu).
const GERCEK_DILIM = {
  'CA|manitoba': 'America/Panama',
  8994: 'America/Denver', // Ogden, Utah
  8729: 'America/New_York', // Ocala, Florida
  11324: 'Australia/Darwin', // Mondorah
  11371: 'Australia/Sydney', // Moorabbin (Melbourne)
};
const gercekDilim = ([id, kod, , bolge]) => GERCEK_DILIM[id] || GERCEK_DILIM[`${kod}|${sade(bolge)}`];
const DENEME_SEHIRLERI = {
  DE: ['berlin'], CA: ['toronto', 'vancouver', 'winnipeg', 'brandon'],
  AU: ['sydney', 'brisbane', 'perth', 'adelaide', 'darwin', 'melbourne', 'hobart', 'cairns'], NO: ['tromso'],
};

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const sade = (s) =>
  String(s || '').toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîûøæåß]/g, (h) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u', ø: 'o', æ: 'ae', å: 'a', ß: 'ss' })[h])
    .normalize('NFD').replace(/[^a-z0-9]/g, '');
/** "FRANKFURT AM MAIN" → "Frankfurt Am Main"; yabancı adlarda I → i (ı değil) */
export const guzelAd = (s) =>
  String(s || '').trim().replace(/\s+/g, ' ').replace(/İ/g, 'I').toLowerCase()
    .replace(/(^|[\s\-/(.])(\p{L})/gu, (_, a, h) => a + h.toUpperCase());

class DurHatasi extends Error {}
const baslangic = Date.now();
let token = null;
let tokenZamani = 0;
let istek = 0;

async function girisYap() {
  for (let i = 0; ; i++) {
    let j = null;
    let neden;
    try {
      const y = await fetch(`${API}/Auth/Login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: process.env.AWQAT_EMAIL, password: process.env.AWQAT_SIFRE }),
        signal: AbortSignal.timeout(60000),
      });
      neden = `HTTP ${y.status}`;
      j = JSON.parse(await y.text());
    } catch (e) {
      neden = `${neden || ''} ${e.message}`;
    }
    if (j && j.success) {
      token = j.data.accessToken;
      tokenZamani = Date.now();
      return;
    }
    if (j) throw new Error(`Giriş başarısız: ${j.message}`); // Diyanet'in kendi yanıtı: yinelenmez
    if (GECICI_MS[i] === undefined) throw new DurHatasi(`girişte sunucuya ulaşılamadı (${neden})`);
    await bekle(GECICI_MS[i]);
  }
}

/** Başarılıysa veri; şehre özgü hata olursa Error; kota/sunucu/süre sorununda DurHatasi (ilerleme saklanır) */
async function api(yol, govde) {
  let yenidenGiris = false;
  for (let i = 0; ; ) {
    if (Date.now() - baslangic > SURE_SINIRI_MS) throw new DurHatasi('süre sınırı');
    if (Date.now() - tokenZamani > 35 * 60000) await girisYap();
    let y;
    let metin;
    let j = null;
    let neden;
    try {
      istek++;
      y = await fetch(`${API}${yol}`, {
        method: govde ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: govde ? JSON.stringify(govde) : undefined,
        signal: AbortSignal.timeout(60000),
      });
      metin = await y.text();
      neden = `HTTP ${y.status}`;
      try { j = JSON.parse(metin); } catch { /* aşağıda */ }
    } catch (e) {
      neden = e.message;
    }
    await bekle(BEKLEME_MS);
    if (j && j.success) return j.data;
    const mesaj = `${yol} → ${neden}: ${(j && j.message) || String(metin || '').slice(0, 150)}`;
    if ((y && y.status === 429) || (j && /kota|quota|limit|too many|çok fazla/i.test(String(j.message)))) throw new DurHatasi(`kota: ${mesaj}`);
    if (y && y.status === 401 && !yenidenGiris) {
      yenidenGiris = true;
      await girisYap();
      continue;
    }
    if (j && y.status < 500) throw new Error(mesaj);
    if (GECICI_MS[i] === undefined) throw new DurHatasi(`sunucu yanıt vermiyor: ${mesaj}`);
    await bekle(GECICI_MS[i++]);
  }
}

const oku = async (url, yoksa) => {
  try { return JSON.parse(await readFile(url, 'utf8')); } catch { return yoksa; }
};
const yaz = async (url, veri) => {
  await mkdir(new URL('.', url), { recursive: true });
  await writeFile(url, JSON.stringify(veri));
};

/** API günleri → yıllık metin; eksik ya da bozuksa Error */
export function yilMetni(yil, gunler) {
  const gun = (Date.UTC(yil + 1, 0, 1) - Date.UTC(yil, 0, 1)) / 86400000;
  const harita = new Map((gunler || []).map((g) => {
    const [gg, aa, yy] = String(g.gregorianDateShort).split('.').map(Number);
    return [Date.UTC(yy, aa - 1, gg), g];
  }));
  let metin = '';
  for (let i = 0; i < gun; i++) {
    const g = harita.get(Date.UTC(yil, 0, 1 + i));
    if (!g) throw new Error(`${yil}: ${harita.size} gün geldi, ${i + 1}. gün yok`);
    for (const a of ALANLAR) {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(g[a] ?? ''));
      if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`${yil}: ${g.gregorianDateShort} ${a} geçersiz (${g[a]})`);
      metin += m[1].padStart(2, '0') + m[2];
    }
  }
  return metin;
}
const sayi = (x) => (x === null || x === undefined || x === '' ? NaN : Number(String(x).replace(',', '.')));
const yilVakti = (id, yil) => api('/api/PrayerTime/DateRange', { cityId: id, startDate: `${yil}-01-01T00:00:00`, endDate: `${yil}-12-31T00:00:00` });
async function yerHesapla(sehir, yil, gunler, metin, bilinenKm) {
  const [id, kod] = sehir;
  const dilimler = ULKELER.find((u) => u[0] === kod)[3];
  const gmt = (ay) => sayi((gunler.find((g) => String(g.gregorianDateShort).startsWith(`01.${ay}.`)) || {}).greenwichMeanTimeZone);
  const km = dilimler.length < 2 ? undefined : Number.isFinite(bilinenKm) ? bilinenKm : sayi((await api(`/api/Place/CityDetail/${id}`)).distanceToKaaba);
  const r = { ...yeriBul({ yil, metin, dilimler, gmtOcak: gmt('01'), gmtTemmuz: gmt('07'), km }), gmt: [gmt('01'), gmt('07')], km };
  const gercek = gercekDilim(sehir);
  if (r.hata || !gercek) return { ...r, metin };
  return { ...r, saatDilimi: gercek, diyanetDilimi: r.saatDilimi, metin: dilimeCevir(yil, metin, r.saatDilimi, gercek) };
}

async function sehirleriListele() {
  const hepsi = await api('/api/Place/Countries');
  const liste = [];
  for (const [kod, adlar] of ULKELER) {
    const u = hepsi.find((x) => adlar.includes(sade(x.name))) || hepsi.find((x) => adlar.includes(sade(x.code)));
    if (!u) {
      console.warn(`${kod}: Diyanet listesinde bulunamadı`);
      continue;
    }
    const eyaletler = await api(`/api/Place/States/${u.id}`);
    for (const e of eyaletler) {
      for (const c of await api(`/api/Place/Cities/${e.id}`)) liste.push([c.id, kod, guzelAd(c.name), eyaletler.length > 1 ? guzelAd(e.name) : '']);
    }
  }
  return liste;
}

async function dene() {
  const s = ['# Yurt dışı paket denemesi', ''];
  const liste = await sehirleriListele();
  const yil = new Date().getUTCFullYear();
  s.push(`Listelenen şehir: ${liste.length}`, '');
  for (const [kod, adlar] of Object.entries(DENEME_SEHIRLERI)) {
    for (const c of liste.filter((x) => x[1] === kod && adlar.includes(sade(x[2])))) {
      try {
        const gunler = await yilVakti(c[0], yil);
        const metin = yilMetni(yil, gunler);
        const { metin: cevrilen, ...r } = await yerHesapla(c, yil, gunler, metin);
        s.push(`- **${c[2]}** (${kod}${c[3] ? `, ${c[3]}` : ''}, ${c[0]}): ${JSON.stringify(r)}`);
        const gunYaz = (i) => metin.slice(i * 24, i * 24 + 24).match(/.{4}/g).join(' ');
        if (r.diyanetDilimi) s.push(`  - 1 Temmuz Diyanet: ${gunYaz(181)} → yayın: ${cevrilen.slice(181 * 24, 182 * 24).match(/.{4}/g).join(' ')}`);
        if (['SE', 'NO', 'GB'].includes(kod)) for (const i of [0, 79, 140, 171, 200]) s.push(`  - ${i + 1}. gün: ${gunYaz(i)}`);
      } catch (e) {
        if (e instanceof DurHatasi) throw e;
        s.push(`- **${c[2]}** (${kod}): HATA ${e.message}`);
      }
    }
  }
  s.push('', `İstek: ${istek}, süre: ${Math.round((Date.now() - baslangic) / 1000)} sn`);
  for (const kod of ULKELER.map((u) => u[0])) s.push(`- ${kod}: ${liste.filter((x) => x[1] === kod).slice(0, 6).map((x) => x[2]).join(', ')}`);
  const metin = `${s.join('\n')}\n`;
  console.log(metin);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, metin);
}

async function uret() {
  const d = await oku(DURUM, {});
  d.sehirler ||= [];
  d.yer ||= {}; // id → [enlem, boylam, dilim, Kâbe uzaklığı]
  d.vakit ||= {}; // yil → { id: 'YYYY-MM' (alındığı ay) }
  d.hata ||= {}; // id → son sorun
  const simdi = new Date();
  const buAy = simdi.toISOString().slice(0, 7);
  const buYil = simdi.getUTCFullYear();
  // Gelecek yıl kasımdan itibaren aranır; yılbaşından önce alınan yıl, yılı gelince bir kez daha alınır
  const yillar = simdi.getUTCMonth() >= 10 ? [buYil, buYil + 1] : [buYil];
  let durma = null;
  let yeni = 0;
  const saklananlar = async () => {
    const dilimler = [...new Set(Object.values(d.yer).map((y) => y[2]))].sort();
    const yerler = d.sehirler
      .filter(([id]) => d.yer[id] && d.vakit[buYil] && d.vakit[buYil][id])
      .map(([id, kod, ad, bolge]) => [id, kod, ad, bolge, d.yer[id][0], d.yer[id][1], dilimler.indexOf(d.yer[id][2])]);
    if (yeni && yerler.length) {
      const surum = Number(new Date().toISOString().slice(0, 13).replace(/\D/g, ''));
      const hazir = Object.keys(d.vakit).map(Number).filter((y) => y >= buYil && Object.keys(d.vakit[y]).length).sort();
      const ulkeler = ULKELER.map(([kod, , adlar]) => [kod, adlar, yerler.filter((y) => y[1] === kod).length]).filter((u) => u[2]);
      await yaz(new URL('yerler.json', CIKTI), { surum, dilimler, yerler });
      await yaz(new URL('surum.json', CIKTI), { surum, yillar: hazir, ulkeler, olusturma: new Date().toISOString(), kaynak: 'T.C. Diyanet İşleri Başkanlığı (Awqat Salah API)' });
    }
    await yaz(DURUM, d);
    return yerler.length;
  };
  try {
    if (!d.sehirler.length || !d.listeZamani || Date.now() - d.listeZamani > LISTE_OMRU_GUN * 86400000) {
      d.sehirler = await sehirleriListele();
      d.listeZamani = Date.now();
    }
    for (const yil of yillar) {
      const alinan = (d.vakit[yil] ||= {});
      let artArda = 0;
      for (const sehir of d.sehirler) {
        const [id, kod, ad] = sehir;
        // Düzeltme listesine yeni eklenen şehir hemen yeniden alınır
        const duzeltilecek = d.yer[id] && gercekDilim(sehir) && d.yer[id][2] !== gercekDilim(sehir);
        if (!duzeltilecek && alinan[id] && (yil !== buYil || alinan[id] >= `${yil}-01`)) continue;
        if (d.hata[id] && d.hata[id][0] === buAy && d.hata[id][1] === yil) continue; // bu ay denendi
        try {
          const gunler = await yilVakti(id, yil);
          // Saat dilimi her yıl yeniden bulunur: ülkeler yaz saati kuralını değiştirebiliyor
          const r = await yerHesapla(sehir, yil, gunler, yilMetni(yil, gunler), d.yer[id] && d.yer[id][3]);
          if (r.hata) throw new Error(r.hata);
          if (!d.yer[id] || yil === buYil) d.yer[id] = [r.enlem, r.boylam, r.saatDilimi, ...(Number.isFinite(r.km) ? [r.km] : [])];
          await yaz(new URL(`${yil}/${id}.json`, CIKTI), { yil, id, bas: `${yil}-01-01`, dilim: r.saatDilimi, vakitler: r.metin });
          alinan[id] = buAy;
          delete d.hata[id];
          artArda = 0;
          if (++yeni % 250 === 0) {
            await saklananlar();
            console.log(`${yil}: ${Object.keys(alinan).length}/${d.sehirler.length}`);
          }
        } catch (e) {
          if (e instanceof DurHatasi) throw e;
          console.warn(`${yil} ${kod} ${ad} (${id}): ${e.message}`);
          artArda++;
          if (yil !== buYil && artArda >= 8) break; // gelecek yıl henüz yayımlanmamış
          if (artArda >= 40) throw new DurHatasi('art arda 40 şehir alınamadı');
          d.hata[id] = [buAy, yil, e.message.slice(0, 160)];
        }
      }
    }
  } catch (e) {
    if (!(e instanceof DurHatasi)) throw e;
    durma = e.message;
  } finally {
    const yayinda = await saklananlar();
    const ozet = [
      '# Yurt dışı vakit paketi', '', `Durum: ${durma ? `yarıda kaldı (${durma}); sonraki çalışmada devam eder` : 'tamamlandı'}`,
      `- Yayındaki şehir: ${yayinda} / ${d.sehirler.length}`, `- Bu çalışmada alınan: ${yeni}, istek: ${istek}`,
      // Denetim için: hangi eyalette kaç şehir hangi dilimde
      ...Object.entries(d.sehirler.reduce((t, [id, kod, , bolge]) => {
        if (!['US', 'CA', 'AU', 'CY'].includes(kod) || !d.yer[id]) return t;
        const k = `${kod} ${bolge}: ${d.yer[id][2]}`;
        return { ...t, [k]: (t[k] || 0) + 1 };
      }, {})).map(([k, n]) => `- ${k} × ${n}`),
      ...Object.entries(d.hata).slice(0, 60).map(([id, h]) => `- ${id}: ${h[2]}`), '',
    ].join('\n');
    console.log(ozet);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, ozet);
  }
  // Hiç ilerleme yokken durduysa görev kırmızı görünsün
  if (durma && !yeni) process.exitCode = 1;
}

if (!process.env.AWQAT_EMAIL || !process.env.AWQAT_SIFRE) {
  console.error('AWQAT_EMAIL / AWQAT_SIFRE tanımlı değil');
  process.exit(1);
}
await girisYap()
  .then(DENEME ? dene : uret)
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
