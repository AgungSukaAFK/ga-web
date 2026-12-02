# Planning: Dukungan Angka Desimal di Semua Nominal Harga

> Status: **KODE FASE 1–4 SELESAI (2026-12-02)**, di-commit sebagai `367075c` ("Fase 1") + perbaikan audit `reduce`. Tersisa: jalankan migrasi 0027 di production & QA manual (lihat akhir §10).
> Target: semua nominal uang bisa punya angka di belakang koma.
> Contoh: `18000,359` → tampil **`Rp 18.000,359`**

---

## 0. Keputusan yang harus dikunci dulu

| # | Keputusan | Rekomendasi | Alasan |
|---|---|---|---|
| K1 | Maks digit desimal | ✅ **DIKUNCI: 3** (konstanta `MONEY_DECIMALS`) | Sesuai contoh. 5 digit sempat dipertimbangkan tapi ditolak: batas nominal aman di JS turun dari ±1 triliun ke ±10 miliar (lihat §1.3). |
| K2 | Desimal 0 di belakang | **Disembunyikan** (`18000` → `Rp 18.000`, `18000,5` → `Rp 18.000,5`) | Dokumen yang tidak memakai desimal tampil persis seperti sekarang. |
| K3 | Prefix | **Tetap `Rp 18.000`** (tanpa titik setelah Rp) | Konsisten dengan seluruh app & hasil cetak sekarang. |
| K4 | Cakupan | **Semua nominal uang** (harga, total, diskon, PPN, PPh, ongkir, budget, petty cash) | Kalau harga satuan berdesimal, total otomatis ikut berdesimal. Membatasi hanya harga satuan malah memaksa pembulatan diam-diam di total. |
| K5 | Data lama yang ternyata sudah berdesimal (lihat §1.2) | **Ditampilkan apa adanya** (maks 3 digit) | Itu memang nilai di DB. **Perlu konfirmasi Finance** karena tampilan PO lama bisa berubah. |
| K6 | Hasil hitung PPN/PPh | **Dibulatkan ke 3 desimal** (bukan ke rupiah penuh) | Konsisten dengan K1. Kalau Finance minta pembulatan ke rupiah penuh, cukup ganti satu helper (`roundTax`). |

---

## 1. Temuan audit

### 1.1 Database — **tidak perlu migrasi**
- Semua kolom uang bertipe `numeric` (presisi bebas): `total_price`, `discount`, `tax`, `postage`, `pph_amount`, `current_budget`, `initial_budget`, `amount`, `actual_amount`, `last_purchase_price`, `change_amount`, dan seterusnya.
- Item MR/PO disimpan di `jsonb`, jadi tidak ada batasan tipe.
- Parameter RPC uang juga `numeric` (`p_amount numeric`). Tidak ada `ROUND`/`::int` terhadap nominal uang; satu-satunya `ROUND` ada di `ppn_rate` (persentase).
- ⚠️ `cost_estimation` bertipe **`text`**, lalu di-`CAST(... AS numeric)` oleh trigger budget. Aman **selama yang disimpan selalu format JS** (`"18000.359"`, titik desimal), **bukan** format lokal (`"18.000,359"`). Saat ini semua penulisan memakai `String(number)` → aman. Aturan ini wajib dijaga (lihat §3.3).

### 1.2 ⚠️ Data lama sudah diam-diam berdesimal
`formatCurrency` sekarang (IDR, `minimumFractionDigits: 0`) **membulatkan ke rupiah penuh**:

```
formatCurrency(2016.63)            → "Rp 2.017"
formatCurrency(18000.359)          → "Rp 18.000"
```

PPN 11% dan PPh dihitung dengan persentase **tanpa pembulatan** lalu disimpan apa adanya. Akibatnya kolom `tax`, `pph_amount`, dan `total_price` di PO lama hampir pasti sudah berisi pecahan, termasuk sampah float seperti `20166.300000000003`.
→ Setelah perubahan ini, PO lama akan tampil misalnya `Rp 2.016,63` padahal sebelumnya `Rp 2.017`. **Nilainya tidak berubah, hanya tampilannya yang jadi jujur.** Lihat K5.
→ Sebelum rilis, jalankan query cek di §6 untuk mengukur berapa dokumen yang terdampak.

### 1.3 Presisi JavaScript
- `3 * 18000.359 = 54001.077000000005` dan `0.1 + 0.2 = 0.30000000000000004` → **semua hasil hitung wajib dibulatkan** (`roundMoney`) sebelum disimpan, dibandingkan, atau di-export.
- `9999999999999.999` → `9999999999999.998` (presisi hilang). Batas `CurrencyInput` sekarang (`9.999.999.999.999`) **terlalu besar** jika ditambah 3 desimal. Batas baru: **`999.999.999.999,999`** (15 digit signifikan, aman).
- **Penjumlahan banyak baris melenceng** walaupun setiap baris sudah di-`roundMoney`. Hasil uji: 500 baris dijumlah dengan `+=` meleset 0,00004 pada total ±4 miliar (diuji dengan 5 desimal; di 3 desimal lebih jarang tapi tetap mungkin). → **Semua penjumlahan uang wajib lewat `sumMoney`** (§2), yang menjumlah dalam satuan bulat (×1000) sehingga eksak sampai `Number.MAX_SAFE_INTEGER / 1000` ≈ **9 triliun**.
- Perbandingan opsi digit (alasan K1):

  | Desimal | Nominal maks aman (input & hitung di JS) |
  |---|---|
  | **3** | **Rp 999.999.999.999,999** |
  | 5 | Rp 9.999.999.999,99999 (`99.999.999.999,99999` sudah jadi `…,99998`) |

  Nominal **bulat** di atas batas tetap aman. Batas ini hanya berlaku untuk nominal yang besar **dan** berdesimal. DB tetap eksak (`numeric`).

### 1.4 Titik sentuh di kode

| Area | Jumlah | Keterangan |
|---|---|---|
| `formatCurrency` (`lib/utils.ts:169`) | 241 panggilan / 67 file | Cukup ubah fungsinya; pemanggil tidak perlu disentuh. |
| `CurrencyInput` (`components/ui/currency-input.tsx`) | 15 file pemakai | Wajib ditulis ulang: sekarang membuang semua non-digit (`/[^0-9]/g`), jadi koma hilang. API (`value: number`, `onValueChange(number)`) **tetap sama**. |
| Formatter lokal | 4 | `PrintablePettyCashDocument.tsx:131` (maks 2 desimal), `item-vendor-history-popover.tsx:46` (maks 2), `filter-panel.tsx:255` (`formatFilterRupiah`), `dokumentasi/_components/step-visuals.tsx:156,165` |
| Rumus total | 7 lokasi | PO create, PO edit (2 effect), `recomputePoFinancials`, PO detail, approval-po, `PrintablePO` |
| Perbandingan uang di client | 4 | `PoEditForm.tsx:644,646,689` (`!==` float), `PcPengembalianForm.tsx:53`, `PcTarikDanaDialog.tsx:213` |
| Input uang bukan `CurrencyInput` | 1 + 4 | `PcAdminForceEditSubVoucherDialog.tsx:205` (`unit_price` memakai `type="number"`); filter min/max total di `purchase-order/page.tsx` & `PoManagementClient.tsx` |
| Excel | `lib/excel-export.ts` + 6 export | `numFmt "#,##0"` membulatkan tampilan; export MR/PO/Barang tidak memakai `currencyColumns` sama sekali |
| Cetak | `PrintablePO`, `PaginatedPrintDocument`, `PrintablePettyCashDocument` | Angka jadi lebih panjang → cek lebar kolom |

---

## 2. Fase 1 — Fondasi: `lib/money.ts` (file baru)

Satu-satunya sumber kebenaran untuk uang.

```ts
export const MONEY_DECIMALS = 3;
export const MAX_MONEY = 999_999_999_999.999;

/** Bulatkan ke MONEY_DECIMALS, half-up simetris (aman utk negatif & kasus 1.0005). */
export function roundMoney(value: number): number;
//  - non-finite / null-ish → 0
//  - pakai trik eksponen string: Number(Math.round(Number(abs + "e3")) + "e-3") * sign
//    (BUKAN Math.round(n * 1000) / 1000 → salah utk 1.0005, dan Math.round(-1.5) = -1)
//  - jika String(abs) sudah berbentuk eksponen (mis. 1e-7) → trik string jadi NaN;
//    tangani: abs < 1e-6 → 0
//  - formatMoney WAJIB roundMoney dulu baru Intl (jangan andalkan pembulatan Intl)

/** Jumlah eksak: tiap nilai → Math.round(roundMoney(v) * 1000) (integer), dijumlah,
 *  lalu dibagi 1000 sekali di akhir. Eksak s.d. ±9 triliun. */
export function sumMoney(values: Iterable<number | null | undefined>): number;

/** qty × harga, dibulatkan — total per baris. */
export function lineTotal(qty: number, price: number): number;
//  = roundMoney(qty * price)

/** "Rp 18.000,359" — trailing zero disembunyikan, maks MONEY_DECIMALS. */
export function formatMoney(value: unknown): string;

/** "18.000,359" tanpa "Rp" — utk cetak & tabel yg prefix-nya terpisah. */
export function formatMoneyNumber(value: unknown): string;

/** Parse teks format id-ID ("18.000,359" / "Rp 18.000,359") → 18000.359. */
export function parseMoneyId(text: string): number;
```

Aturan `formatMoney`:
- Memakai `Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: MONEY_DECIMALS })`. Instance di-cache di level modul (jangan `new` per panggilan, karena dipanggil ratusan kali per render tabel).
- `null`/`undefined`/`NaN`/`""` → `"Rp 0"` (sama dengan perilaku `formatCurrency` sekarang).
- Menerima `string` (`cost_estimation` dari DB bertipe text) → `Number(value)` lalu `roundMoney`.
- Hasil Intl memakai NBSP setelah "Rp". **Biarkan** (sama seperti sekarang; mencegah "Rp" terpisah baris).

`lib/utils.ts` → `formatCurrency` cukup jadi `export const formatCurrency = formatMoney;`. **Signature tidak berubah**, sehingga 241 pemanggil tidak perlu disentuh.

### Tabel uji wajib (dijalankan dengan script node sebelum lanjut ke fase 2)

| Input | `formatMoney` | `roundMoney` |
|---|---|---|
| `18000` | `Rp 18.000` | `18000` |
| `18000.359` | `Rp 18.000,359` | `18000.359` |
| `18000.3595` | `Rp 18.000,36` | `18000.36` (bukan `.359`) |
| `18000.5` | `Rp 18.000,5` | `18000.5` |
| `1.0005` | `Rp 1,001` | `1.001` |
| `54001.077000000005` | `Rp 54.001,077` | `54001.077` |
| `0.1 + 0.2` | `Rp 0,3` | `0.3` |
| `-1.5` | `-Rp 1,5` | `-1.5` |
| `"18000.359"` (string) | `Rp 18.000,359` | — |
| `null` / `""` / `"abc"` | `Rp 0` | `0` |
| `999999999999.999` | `Rp 999.999.999.999,999` | sama |
| `1e-7` | `Rp 0` | `0` (bukan `NaN`) |

| Uji `sumMoney` | Hasil wajib |
|---|---|
| `sumMoney([0.1, 0.2])` | `0.3` |
| 500 × `lineTotal(7, 1234567.891)` | `4320987618.5` (eksak; bandingkan dengan `+=` biasa) |
| `sumMoney([])` / `sumMoney([null, undefined])` | `0` |
| `sumMoney([18000.359, -18000.359])` | `0` |

---

## 3. Fase 2 — `CurrencyInput` (tulis ulang, API tetap)

### 3.1 Spesifikasi perilaku

| Aksi user | Tampilan | `onValueChange` |
|---|---|---|
| ketik `18000` | `Rp 18.000` | `18000` |
| lanjut ketik `,` | `Rp 18.000,` | `18000` (koma **tidak boleh hilang**) |
| lanjut ketik `3` | `Rp 18.000,3` | `18000.3` |
| lanjut ketik `0` | `Rp 18.000,30` | `18000.3` (nol **tidak boleh hilang saat mengetik**) |
| ketik digit desimal ke-4 | ditolak, tampilan tidak berubah | — |
| ketik `.` saat belum ada koma | diperlakukan sebagai `,` | — |
| ketik `,` kedua | ditolak | — |
| ketik `0` lalu `,5` | `Rp 0` → `Rp 0,` → `Rp 0,5` | `0` → `0` → `0.5` |
| ketik `,5` di field kosong | `Rp 0,5` | `0.5` |
| `007` | `Rp 7` | `7` |
| melebihi `MAX_MONEY` | ditolak | — |
| **blur** `Rp 18.000,30` | `Rp 18.000,3` | — |
| **blur** `Rp 18.000,` | `Rp 18.000` | — |
| **blur** nilai 0 | kosong (placeholder `Rp 0`, sama dengan sekarang) | — |
| paste `18.000,359` | `Rp 18.000,359` | `18000.359` |
| paste `18000.359` / `18,000.359` | lihat aturan paste | — |
| edit digit di tengah | **kursor tetap di posisinya** (tidak loncat ke akhir) | — |

### 3.2 Detail implementasi (sumber bug yang harus dihindari)

1. **Bug yang sudah ada sekarang:** nilai `0` diformat jadi `""`, sehingga user **tidak bisa mengetik `0,5`**. Saat mengetik, `0` harus tetap tampil; pengosongan hanya terjadi saat blur.
2. **Sinkronisasi prop `value` → tampilan:** pertahankan logika lama. Tampilan hanya ditimpa jika `parse(display) !== value`, sehingga keadaan antara seperti `18.000,` dan `18.000,30` tidak tertimpa. Perbandingan memakai `roundMoney` di kedua sisi.
3. **Konversi `.` → `,`:** deteksi melalui `InputEvent.data === "."` di `onChange` (`e.nativeEvent`), **bukan** `onKeyDown`. Keyboard virtual Android mengirim `key = "Unidentified"`. Fallback: bandingkan string lama dan baru; jika satu-satunya sisipan adalah `.` dan belum ada koma, ubah jadi `,`.
4. **Aturan paste** (`onPaste`, `preventDefault`, lalu parse sendiri):
   - ada `.` **dan** `,` → separator yang **paling akhir** adalah desimal (`18.000,359` dan `18,000.359` → `18000.359`)
   - hanya `,` → desimal
   - hanya `.`, lebih dari satu kali → ribuan (`1.000.000`)
   - hanya `.`, satu kali dengan **tepat 3 digit** di belakangnya → **ribuan** (konvensi id-ID: `18.000` = delapan belas ribu)
   - hanya `.`, satu kali dengan 1, 2, atau ≥4 digit → desimal (`18000.5`)
   - Desimal di luar batas → dibulatkan `roundMoney`, lalu muncul toast info.
5. **Posisi kursor:** sebelum memformat ulang, hitung jumlah karakter bermakna (digit + koma) di kiri kursor. Setelah render, letakkan kursor setelah karakter bermakna ke-N (`useLayoutEffect`). Ref yang di-forward harus di-merge dengan ref internal.
6. Tambahkan `inputMode="decimal"` supaya keyboard HP menampilkan tombol desimal.
7. Prop opsional baru `decimals?: number` (default `MONEY_DECIMALS`). Isi `0` untuk field yang harus tetap bulat jika nanti ada keputusan begitu. Pemakai lama tidak perlu diubah.

### 3.3 Aturan simpan
- Nilai yang dikirim ke Supabase **selalu `number`** (atau `String(number)` untuk `cost_estimation`), **selalu lewat `roundMoney`**.
- **Dilarang** menyimpan hasil `formatMoney` ke DB. Trigger budget meng-cast `cost_estimation` ke numeric dan akan error jika menerima `"18.000,359"`.

---

## 4. Fase 3 — Perhitungan & perbandingan

Prinsip:
1. Total per baris = `lineTotal(qty, price)`.
2. Subtotal = `sumMoney(baris.map(lineTotal))`. **Tidak boleh** `reduce` dengan `+` biasa untuk uang.
3. Hasil persentase (PPN, PPh, DP) → `roundMoney`.
4. Grand total = `sumMoney([dpp, -pph, ppn, ongkir])`.
5. Setiap perbandingan memakai nilai yang sudah dibulatkan.

Dengan aturan ini, total = jumlah baris yang tercetak (tidak selisih 0,001 di kertas), dan hasil hitung di browser identik dengan `SUM` numeric di DB.

| File | Perubahan |
|---|---|
| `purchase-order/create/page.tsx` ~706–735, 788, 870, 1099 | `item.total_price = lineTotal(qty, price)`; subtotal = `sumMoney(...)`; `tax` & `pph_amount` → `roundMoney`; `total_price` → `sumMoney`. |
| `purchase-order/edit/PoEditForm.tsx` 607–691, 754, 841, 1196 | Sama seperti di atas. **Penting:** perbandingan `prev.total_price !== grandTotal` (644, 646, 689) harus membandingkan nilai yang sudah di-`roundMoney`. Tanpa itu, PO lama dari DB (`20166.3`) vs hasil hitung (`20166.300000000003`) dianggap berubah, sehingga form langsung "dirty" saat dibuka dan total lama tertimpa diam-diam. |
| `services/purchaseOrderService.ts:652` `recomputePoFinancials` | Sama. Rumus harus **identik** dengan create/edit; sebaiknya diekstrak ke satu fungsi `computePoFinancials` di `lib/money.ts` atau `lib/po-calc.ts` lalu dipakai keempat tempat (create, edit×2, service), supaya tidak ada drift. |
| `purchase-order/[id]/page.tsx:2220`, `approval-po/[id]/page.tsx:140`, `PrintablePO.tsx` | Subtotal tampilan = `sumMoney(items.map(i => lineTotal(i.qty, i.price)))` (pakai fungsi yang sama). |
| MR: `material-request/buat/page.tsx:462`, `material-request/[id]/page.tsx:483,550`, `mr-management/edit/[id]/page.tsx:252` | Total dihitung dengan `sumMoney` + `lineTotal`; simpan `cost_estimation: String(total)` (sudah bulat, sehingga tidak ada `…000000005` di kolom text). |
| `PcPengembalianForm.tsx:53` | `roundMoney(amount) > roundMoney(sisa)`, supaya sisa `0,3` tidak ditolak karena `0.30000000000000004`. |
| `PcTarikDanaDialog.tsx:213, 316` | Subtotal per baris → `lineTotal`; total → `sumMoney`; perbandingan `overBudget` memakai nilai yang sudah dibulatkan. |
| Total petty cash lain (`PcItemsEditor`, `DeklarasiClient`, `PcCreateVoucherDialog`, dll.) | Grep `reduce(` + `qty`/`price`/`amount` di `components/petty-cash` dan `app/(With Sidebar)/petty-cash`; ganti ke `sumMoney`/`lineTotal`. Validasi utama tetap di RPC (numeric, eksak), jadi client hanya perlu tidak memblokir secara keliru. |
| Agregat tampilan lain (dashboard, budget-history, rekap) | Grep `reduce(` yang menjumlah nominal uang di `app/`, `components/`, `services/`; ganti ke `sumMoney`. Penjumlahan non-uang (count, qty) **tidak** diubah. |

**Pengaman agar tidak ada yang terlewat:** setelah fase 3 selesai, jalankan grep `reduce\(` di semua file yang meng-import `formatCurrency`/`formatMoney`, lalu periksa satu per satu bahwa setiap penjumlahan uang sudah memakai `sumMoney`. Daftar hasil grep dicatat di PR.

> Validasi server (RPC petty cash: "melebihi sisa Voucher", "melebihi nominal tarikan", dll.) memakai `numeric` sehingga eksak. Bagian ini **tidak perlu diubah**. Yang perlu dijaga adalah client mengirim nilai yang sudah di-`roundMoney`, supaya `0.30000000000000004` tidak ditolak server terhadap sisa `0.3`.

---

## 5. Fase 4 — Formatter lokal, input lain, Excel, cetak

**Formatter lokal → ganti ke `lib/money.ts`:**
- `components/petty-cash/PrintablePettyCashDocument.tsx:131,147` → `formatMoneyNumber` / `formatMoney` (sekarang maks 2 desimal).
- `components/item-vendor-history-popover.tsx:46` → `formatMoneyNumber` (maks 2 → 3).
- `components/filter-panel.tsx:255` `formatFilterRupiah` → `formatMoney`.
- `dokumentasi/_components/step-visuals.tsx:156,165` → hanya data contoh; samakan supaya konsisten (opsional).
- **Jangan** ubah `toLocaleString` yang bukan uang (tanggal, jumlah baris, pagination, qty, durasi).

**Input:**
- `PcAdminForceEditSubVoucherDialog.tsx:205` `unit_price` → ganti ke `CurrencyInput` (sekarang `type="number"`, sehingga pemisah desimal tergantung locale browser/OS).
- Filter min/max total harga (`purchase-order/page.tsx` ~1185/1195, `PoManagementClient.tsx` ~724/734) → tambahkan `step="any"` supaya browser tidak menandai desimal sebagai invalid. Prioritas rendah.

**Excel (`lib/excel-export.ts:97`):**
- `numFmt "#,##0"` → **per sel**: nilai bulat memakai `"#,##0"`, nilai berdesimal memakai `"#,##0.###"`. (Jika `"#,##0.###"` dipasang untuk satu kolom penuh, angka bulat tampil `18.000,` dengan titik/koma menggantung di Excel.)
- Nilai sel di-`roundMoney` sebelum `addRow` (buang `…000000005`).
- Tambahkan `currencyColumns` di export yang sekarang belum memakainya: `purchase-order/page.tsx:774,787,788`, `PoManagementClient.tsx:406`, `MrManagementClient.tsx:626,639,640`, `MaterialRequestClient.tsx:728,741,742`, `BarangClient.tsx:311`. `exportStyledExcel` perlu parameter `currencyColumns` (sekarang hanya ada di versi workbook).

**Cetak:**
- `PrintablePO.tsx` & `PaginatedPrintDocument.tsx`: kolom harga (`pcx-width-12/14/15`) diuji dengan kasus terpanjang `Rp 999.999.999,999`. Pastikan `whitespace-nowrap` di sel nominal; jika meluber, perkecil font kolom angka saja, bukan seluruh tabel.
- `PrintablePettyCashDocument.tsx`: sama.

---

## 6. Query cek data (jalankan di Supabase sebelum rilis, read-only)

```sql
-- Berapa PO yang nominalnya sudah berdesimal (akan tampil beda setelah rilis)
select count(*) filter (where tax <> trunc(tax))                  as tax_desimal,
       count(*) filter (where pph_amount <> trunc(pph_amount))    as pph_desimal,
       count(*) filter (where total_price <> trunc(total_price))  as total_desimal,
       count(*) filter (where total_price <> round(total_price, 3)) as total_lebih_3_desimal
from purchase_orders;

-- Contoh 20 PO terdampak, untuk dibandingkan sebelum/sesudah oleh Finance
select kode_po, tax, pph_amount, total_price
from purchase_orders
where total_price <> trunc(total_price)
order by created_at desc limit 20;
```

> Nama tabel/kolom dicek ulang terhadap skema sebelum dijalankan. Lakukan cek serupa untuk tabel petty cash (`amount`, `actual_amount`, `total_amount`) dan `cost_centers.current_budget`.

Opsional: migrasi **normalisasi** `update ... set total_price = round(total_price, 3)` untuk membersihkan sampah float. **Tidak wajib**, karena tampilan sudah dibulatkan oleh `formatMoney`. Jangan dijalankan tanpa persetujuan dan backup.

---

## 7. Urutan eksekusi & checkpoint

| Fase | Isi | File | Checkpoint lulus |
|---|---|---|---|
| 1 | `lib/money.ts` + `formatCurrency` delegasi | 2 | Semua baris tabel uji §2 cocok; `npm run build` lulus |
| 2 | `CurrencyInput` | 1 | Semua baris §3.1 lulus manual di desktop **dan** HP Android |
| 3 | Kalkulasi & perbandingan | ±12 | Skenario QA A–D lulus |
| 4 | Formatter lokal, input lain, Excel, cetak | ±12 | Skenario QA E–G lulus |
| — | Total | **±27 file disentuh langsung, 0 migrasi DB** | `npm run build` + `npm run lint` bersih |

Fase 1+2 bisa dirilis sendiri (input sudah bisa berdesimal, tampilan sudah benar). Fase 3 **wajib** ikut di rilis yang sama dengan fase 2. Tanpa fase 3, user bisa memasukkan desimal sementara total masih memuat sampah float dan validasi PO edit menjadi kacau.

---

## 8. Skenario QA

- **A. PO baru berdesimal:** 3 item, harga `18.000,359` qty 3 → total item `Rp 54.001,077`; diskon `1.000,5`; PPN 11%; PPh 23; ongkir `15.000,25`. Cek create → detail → edit (form tidak dirty saat dibuka) → approval → cetak → Excel; **angka harus sama persis di semua tempat**.
- **B. PO lama:** buka PO lama hasil query §6. Detail menampilkan desimal asli; buka edit lalu simpan **tanpa mengubah apa pun** → `total_price` di DB **tidak berubah** (kecuali pembersihan sampah float di digit ke-4 dan seterusnya).
- **C. PO bulat:** PO dengan harga & pajak bulat tampil **identik** dengan sebelum perubahan (tanpa `,0`).
- **D. MR:** estimasi harga desimal → `cost_estimation` tersimpan `"54001.077"` (titik, tanpa Rp); budget cost center berkurang tepat `54001.077` (cek `budget_history`).
- **E. Petty cash:** tarik dana desimal sampai tepat sisa voucher (`x,3`) → **lolos**; lebih `0,001` → ditolak server dengan pesan yang benar. Deklarasi & pengembalian dengan pola yang sama.
- **F. Excel:** buka di Excel dengan regional Indonesia dan English. Angka bulat tanpa koma menggantung; angka desimal tampil benar; sel bertipe angka (bisa di-SUM).
- **G. Cetak:** nominal terpanjang tidak meluber di PO & petty cash A4.
- **H. Input edge:** semua baris tabel §3.1, termasuk paste, kursor di tengah, keyboard HP.

---

## 9. Di luar cakupan
- Qty berdesimal (sudah `numeric`, tidak disentuh).
- Mata uang selain IDR.
- ~~Mengubah validasi server/RPC (sudah eksak).~~ → ternyata perlu, lihat §10.1.
- Normalisasi data lama di DB (opsional, terpisah, perlu persetujuan).

---

## 10. Catatan implementasi (penyimpangan dari rencana)

1. **Migrasi `0027_money_decimal_rounding.sql` DIBUTUHKAN** (rencana awal: 0 migrasi).
   RPC `create_petty_cash_sub_voucher` menghitung ulang `qty × unit_price` di server tanpa pembulatan dan membandingkannya dengan total Voucher dari client. Dengan qty pecahan, hasilnya bisa lebih besar (0,7 × 18.000,359 = 12.600,2513 > 12.600,251), sehingga Tarik Dana penuh ditolak. Migrasi ini membulatkan `round(qty × unit_price, 3)` per baris di RPC tersebut dan di `admin_force_update_sub_voucher`. Selain baris bertanda `0027:`, isi fungsi identik dengan versi sebelumnya (sudah dicek dengan diff). **Harus dijalankan di production SEBELUM/BERSAMAAN deploy frontend.**
2. **`lineTotal` memakai aritmatika desimal eksak (BigInt)**, bukan float, supaya identik dengan `round(numeric, 3)` Postgres, termasuk kasus seri (1,5 × 0,333 = 0,4995 → 0,5). Sudah diuji pada 200.000 pasangan acak.
3. **Rumus PO disatukan** di `lib/po-calc.ts` (`computePoFinancials`, `poSubtotal`) dan dipakai create, edit, `recomputePoFinancials`, detail, approval, dan cetak. Sudah diuji: identik dengan rumus lama untuk 100.000 PO acak berharga bulat.
4. **Bug lama yang ikut diperbaiki:** di form create PO mode PPN *manual*, mengubah nominal PPN tidak memperbarui Grand Total (`poForm.tax` tidak ada di dependency effect).
5. **Form edit PO & edit MR** memakai `moneyEquals` saat membandingkan hasil hitung dengan data DB. Akibatnya data lama yang berisi sampah float tidak membuat form langsung "dirty" atau menimpa nilai saat dibuka.
6. `item-vendor-history-popover` & `insight-detail` **tidak** diubah, karena yang diformat di sana adalah qty, bukan uang (keliru di §1.4). Cetak petty cash: qty tetap maks 2 desimal (`formatQty`), nominal 3 desimal.
7. Logika ketik `CurrencyInput` dipisah ke `lib/currency-input-logic.ts` (murni, bisa diuji). Komponen asli sudah diuji di DOM (jsdom + React 19): 21 skenario lulus, termasuk kursor, paste, backspace di titik ribuan, sinkronisasi prop, dan forwardRef.
8. **Audit `reduce(` (checkpoint fase 3):** tiga `totalOf` di `MrTemplateClient`, `MrHistoryPickerDialog`, `MrTemplatePickerDialog` masih menjumlah `qty × estimasi_harga` dengan `+` biasa → sudah diganti ke `sumMoney`/`lineTotal`. Sisa `reduce` lain menjumlah qty/count (bukan uang) atau data contoh bulat (`step-visuals`), jadi dibiarkan.

### Yang belum diverifikasi (perlu QA manual di browser)
- Skenario QA §8 end-to-end dengan data & login asli (terutama **E. Petty cash** setelah migrasi 0027 dijalankan).
- **G. Cetak**: lebar kolom nominal terpanjang di PO & petty cash A4.
- **F. Excel**: tampilan di Excel regional Indonesia & English.
- Keyboard virtual Android/iOS di `CurrencyInput` (konversi titik → koma).
