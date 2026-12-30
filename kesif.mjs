// Kur'an Bilmek — yurt dışı vakitleri için KEŞİF (yalnızca okur, hiçbir şey yayınlamaz)
//
// Diyanet Awqat Salah API'de seçilen ülkelerin kaç şehri olduğunu, isteklerin ne kadar sürdüğünü,
// kota hakkında sunucunun ne söylediğini ve birkaç örnek şehrin yıllık vakitlerini rapora yazar.
// docs/ klasörüne DOKUNMAZ; çıktı yalnızca kesif-rapor/ klasörüdür.
//
// Kota bilerek tüketilmez: "çok fazla istek / kota" yanıtı gelirse betik hemen durur ve o ana kadarki
// raporu yazar. Şifre yalnızca GitHub Secrets'tan okunur (AWQAT_EMAIL, AWQAT_SIFRE).
import { writeFile, mkdir, appendFile } from 'node:fs/promises';

const API = 'https://awqatsalah.diyanet.gov.tr';
const CIKTI = new URL('./kesif-rapor/', import.meta.url);
const BEKLEME_MS = Number(process.env.BEKLEME_MS || 400);
const EN_FAZLA_ISTEK = Number(process.env.EN_FAZLA_ISTEK || 600);
const SURE_SINIRI_MS = 30 * 60 * 1000; // giriş anahtarı 45 dk geçerli; yenilemeye gerek kalmasın
const ARDISIK_HATA_SINIRI = 4;

// Ad eşleşmesi sadeleştirilmiş adın ya da kodun TAMAMIYLA yapılır
const ULKELER = [
  ['Almanya', ['almanya', 'germany']],
  ['Avusturya', ['avusturya', 'austria']],
  ['Hollanda', ['hollanda', 'netherlands', 'thenetherlands']],
  ['Belçika', ['belcika', 'belgium']],
  ['Fransa', ['fransa', 'france']],
  ['İsviçre', ['isvicre', 'switzerland']],
  ['İngiltere', ['ingiltere', 'birlesikkrallik', 'england', 'unitedkingdom']],
  ['ABD', ['abd', 'amerika', 'amerikabirlesikdevletleri', 'usa', 'unitedstates', 'unitedstatesofamerica']],
  ['Kanada', ['kanada', 'canada']],
  ['Avustralya', ['avustralya', 'australia']],
  ['İsveç', ['isvec', 'sweden']],
  ['Danimarka', ['danimarka', 'denmark']],
  ['Norveç', ['norvec', 'norway']],
  ['KKTC', ['kktc', 'kuzeykibris', 'kuzeykibristurkcumhuriyeti', 'northerncyprus', 'kibris', 'cyprus']],
  ['Bulgaristan', ['bulgaristan', 'bulgaria']],
  ['Yunanistan', ['yunanistan', 'greece']],
  ['Azerbaycan', ['azerbaycan', 'azerbaijan']],
];
// Telefondaki hesapla karşılaştırılacak örnekler: [ülke, şehir adları]
const ORNEKLER = [
  ['Almanya', ['berlin']],
  ['Hollanda', ['amsterdam']],
  ['İngiltere', ['londra', 'london']],
  ['ABD', ['newyork', 'newyorkcity']],
  ['İsveç', ['stockholm', 'stokholm']],
  ['Norveç', ['tromso']],
];

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const sade = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîûø]/g, (h) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u', ø: 'o' })[h])
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '');

class KotaHatasi extends Error {}
class DurHatasi extends Error {}

const baslangic = Date.now();
const kotaBasliklari = {};
const sureler = { yer: [], vakit: [] };
const hatalar = [];
let token = null;
let istek = 0;
let ardisikHata = 0;

async function girisYap() {
  const y = await fetch(`${API}/Auth/Login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: process.env.AWQAT_EMAIL, password: process.env.AWQAT_SIFRE }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await y.json().catch(() => null);
  if (!j || !j.success) throw new Error(`Giriş başarısız (${y.status}): ${(j && j.message) || 'yanıt okunamadı'}`);
  token = j.data.accessToken;
}

/** Tek istek; yineleme yok (kota harcanmasın). Hata olursa null döner, kota yanıtında durur. */
async function api(yol, govde) {
  if (istek >= EN_FAZLA_ISTEK) throw new DurHatasi(`istek sınırına gelindi (${EN_FAZLA_ISTEK})`);
  if (Date.now() - baslangic > SURE_SINIRI_MS) throw new DurHatasi('süre sınırına gelindi (30 dk)');
  istek++;
  const t0 = Date.now();
  let mesaj;
  try {
    const y = await fetch(`${API}${yol}`, {
      method: govde ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: govde ? JSON.stringify(govde) : undefined,
      signal: AbortSignal.timeout(60000),
    });
    const metin = await y.text();
    sureler[govde ? 'vakit' : 'yer'].push(Date.now() - t0);
    for (const [ad, deger] of y.headers) if (/rate|limit|quota|retry/i.test(ad)) kotaBasliklari[ad] = deger;
    let j = null;
    try {
      j = JSON.parse(metin);
    } catch {
      // JSON değilse aşağıda hata olarak yazılır
    }
    if (y.ok && j && j.success) {
      ardisikHata = 0;
      await bekle(BEKLEME_MS);
      return j.data;
    }
    mesaj = `HTTP ${y.status}: ${(j && j.message) || metin.slice(0, 200)}`;
    if (y.status === 429 || /kota|quota|limit|too many|çok fazla/i.test(mesaj)) throw new KotaHatasi(`${yol} → ${mesaj}`);
  } catch (e) {
    if (e instanceof KotaHatasi) throw e;
    mesaj = e.message;
  }
  hatalar.push(`${yol} → ${mesaj}`);
  if (++ardisikHata >= ARDISIK_HATA_SINIRI) throw new DurHatasi(`art arda ${ardisikHata} istek başarısız oldu`);
  await bekle(BEKLEME_MS);
  return null;
}

const ortalama = (d) => (d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length) : null);
const tr = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function raporMetni(r) {
  const s = ['# Yurt dışı vakitleri keşfi', '', `Durum: ${r.durma ? `**ERKEN DURDU** (${r.durma})` : 'tamamlandı'}`, ''];
  s.push(`Diyanet listesindeki ülke sayısı: ${tr(r.tumUlkeler.length)}`, '');
  s.push('| Ülke | Eyalet / bölge | Şehir | Not |', '|---|---|---|---|');
  for (const u of r.ulkeler) s.push(`| ${u.ad} | ${tr(u.eyalet)} | ${tr(u.sehirler.length)} | ${u.not || ''} |`);
  s.push('', `- Toplam şehir: **${tr(r.toplam)}** (yalnızca okunabilenler)`);
  s.push(`- Paket için gereken istek (2 yıl): **${tr(r.toplam * 2)}**`);
  s.push(`- Tahmini süre: ${r.tahminiDakika === null ? 'ölçülemedi' : `**${tr(r.tahminiDakika)} dk**`} (yıllık vakit isteği ort. ${r.vakitMs ?? '?'} ms + ${BEKLEME_MS} ms bekleme)`);
  s.push(`- Keşifte yapılan istek: ${tr(r.istek)}`);
  s.push(`- Sunucunun kota başlıkları: ${Object.keys(r.kotaBasliklari).length ? JSON.stringify(r.kotaBasliklari) : 'yok (kota buradan öğrenilemedi)'}`);
  s.push('', '## Örnek şehirler', '');
  for (const o of r.ornekler) s.push(`- ${o.ulke}: ${o.sehir ? `${o.sehir} (${o.id}), ${o.gunler ? `${o.gunler.length} gün` : 'vakit alınamadı'}` : 'şehir listede bulunamadı'}`);
  if (r.hatalar.length) s.push('', '## Hatalar', '', ...r.hatalar.slice(0, 40).map((h) => `- ${h}`));
  return `${s.join('\n')}\n`;
}

async function main() {
  if (!process.env.AWQAT_EMAIL || !process.env.AWQAT_SIFRE) throw new Error('AWQAT_EMAIL / AWQAT_SIFRE tanımlı değil');
  await girisYap();
  const r = { durma: null, tumUlkeler: [], ulkeler: [], ornekler: [] };
  try {
    r.tumUlkeler = (await api('/api/Place/Countries')) || [];
    if (!r.tumUlkeler.length) throw new DurHatasi('ülke listesi alınamadı');

    // Örnek vakitler, ilgili ülke okununca hemen alınır: betik erken dursa da karşılaştırma verisi olsun
    const yil = Number(process.env.ORNEK_YIL) || new Date().getUTCFullYear();
    for (const [ad, adlar] of ULKELER) {
      const eslesen = r.tumUlkeler.filter((x) => adlar.includes(sade(x.name)) || adlar.includes(sade(x.code)));
      const u = { ad, eyalet: 0, sehirler: [], not: '' };
      r.ulkeler.push(u);
      if (!eslesen.length) {
        u.not = 'Diyanet listesinde eşleşmedi';
        continue;
      }
      if (eslesen.length > 1) u.not = `birden çok eşleşme: ${eslesen.map((x) => x.name).join(', ')}`;
      let eksik = 0;
      for (const ulke of eslesen) {
        const eyaletler = await api(`/api/Place/States/${ulke.id}`);
        if (!eyaletler) {
          eksik++;
          continue;
        }
        u.eyalet += eyaletler.length;
        for (const e of eyaletler) {
          const sehirler = await api(`/api/Place/Cities/${e.id}`);
          if (!sehirler) eksik++;
          else for (const c of sehirler) u.sehirler.push([c.id, c.name, e.name]);
        }
      }
      if (eksik) u.not = [u.not, `${eksik} liste okunamadı`].filter(Boolean).join('; ');

      const ornek = ORNEKLER.find(([o]) => o === ad);
      if (ornek) {
        const c = u.sehirler.find(([, n]) => ornek[1].includes(sade(n)));
        const o = { ulke: ad, sehir: c ? c[1] : null, id: c ? c[0] : null, gunler: null };
        r.ornekler.push(o);
        if (c) {
          o.gunler = await api('/api/PrayerTime/DateRange', {
            cityId: c[0],
            startDate: `${yil}-01-01T00:00:00`,
            endDate: `${yil}-12-31T00:00:00`,
          });
        }
      }
      console.log(`${ad}: ${u.eyalet} eyalet, ${u.sehirler.length} şehir ${u.not}`);
    }
  } catch (e) {
    if (!(e instanceof KotaHatasi || e instanceof DurHatasi)) throw e;
    r.durma = e instanceof KotaHatasi ? `kota: ${e.message}` : e.message;
  }

  r.toplam = r.ulkeler.reduce((t, u) => t + u.sehirler.length, 0);
  r.vakitMs = ortalama(sureler.vakit);
  r.tahminiDakika = r.vakitMs === null ? null : Math.ceil((r.toplam * 2 * (r.vakitMs + BEKLEME_MS)) / 60000);
  Object.assign(r, { istek, kotaBasliklari, hatalar });
  await mkdir(CIKTI, { recursive: true });
  const metin = raporMetni(r);
  await writeFile(new URL('rapor.md', CIKTI), metin);
  await writeFile(new URL('rapor.json', CIKTI), JSON.stringify(r));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, metin);
  console.log(`\n${metin}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
