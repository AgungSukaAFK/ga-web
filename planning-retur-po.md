# Planning: Retur Barang PO (Salah Barang / Rusak / Spek Beda)

> Status: **SUDAH DIIMPLEMENTASI, belum di-deploy** (2026-12-23). Langkah §11 no. 1–8 selesai; `npx tsc`, lint, dan `npm run build` lulus. Matriks §12 sudah diuji ke SQL (PGlite) dan ke planner murni. Uji UI end-to-end di database dev belum dilakukan.
> **Sebelum deploy:** jalankan `supabase/migrations/0034_po_returns.sql` di Supabase. Daftar PO, picker MR, dan checklist penerimaan langsung membaca kolom `return_ledger` / `return_summary`.
> Masalah: barang yang datang tidak sesuai PO (contoh: MR dan PO mencatat item A, yang datang barang lain). Checklist penerimaan sekarang cuma mencatat **qty**. Akibatnya barang salah tercatat "diterima" (lalu ikut dikirim ke requester) atau "belum datang" (padahal fisiknya ada di gudang dan harus diretur). Sistem juga belum melacak barang salahnya, uangnya, dan akhir MR/PO-nya.

---

## 0. Keputusan yang dikunci

| # | Keputusan | Isi |
|---|---|---|
| K1 | Satuan kasus | **1 kasus retur = 1 baris PO.** Satu kali submit checklist bisa membuat beberapa kasus sekaligus (satu per baris yang ditolak). |
| K2 | Resolusi | Dijalankan **per qty** dan boleh dicampur dalam satu kasus: **Terima pengganti** (tukar), **Terima apa adanya** (rusak/spek beda: identitas tetap; salah barang: **konversi A → B**, baris dipecah kalau sebagian qty), dan **Tutup** (vendor tidak mengirim). Untuk qty yang ditutup, MR-nya dipilih: **Pesan ulang** atau **Batalkan dari MR**. |
| K3 | Uang | Refund atau potong tagihan dicatat per transaksi dengan bukti. **Kerugian = nilai qty ditutup − uang kembali.** Refund 0 hanya berarti kerugiannya penuh. |
| K4 | Approval kerugian | Approver **PO** (type Mengetahui, Menyetujui, Payment Approval; tanpa Receiver dan Payment Validator; satu user cukup sekali) memproses **paralel**. **Admin final** setelah semuanya setuju. |
| K5 | Budget kerugian | Memotong cost center yang **dipilih saat pengajuan** (default: cost center MR) dan ikut disetujui approver. Baris `cost_center_history` kerugian **tidak memakai `mr_id`** (pakai `po_return_id`) supaya tidak masuk netting potongan estimasi MR (trigger `handle_mr_budget_deduction`, 0011). |
| K6 | Barang salah yang tidak dikembalikan | **Cukup dicatat** (qty, alasan, foto). Tidak masuk Stok GA. |
| K7 | Vendor | Indikator retur/kerugian vendor muncul saat memilih vendor di form PO dan di halaman vendor. **Hanya peringatan, tidak memblok.** |
| K8 | Pemulihan | Refund yang masuk **setelah** kerugian disetujui mengurangi kerugian dan mengembalikan budget ke cost center yang dibebani. |
| K9 | Peran | Keputusan resolusi dan konfirmasi uang: **Purchasing, Finance, GA, admin.** Persetujuan "terima apa adanya": **requester MR** (admin boleh atas nama requester, alasan wajib). Detail di §3.4. |
| K10 | Status | **Status PO tidak ditambah.** Label PO diturunkan dari kasus retur (§5.1). **Status item MR ditambah satu: `Retur Vendor`** (label "Retur ke Vendor"). |
| K11 | Batas retur | Qty yang **sudah dikonfirmasi requester** (BAST / scan QR) tidak bisa diretur. Itu klaim garansi, di luar sistem. |
| K12 | Kunci edit | PO yang pernah punya retur: **item PO terkunci permanen** (ledger retur menunjuk index baris). MR dengan retur aktif: edit baris dan Konversi Barang untuk baris itu terkunci sampai returnya selesai. |
| K13 | Akhir PO | PO tetap aktif selama ada uang yang hilang. PO **otomatis `Cancelled`** hanya kalau tidak ada satu pun barang PO itu yang diterima **dan** semuanya kembali lewat refund penuh (§4.6). Alasannya: laporan pengeluaran dashboard menghitung `total_price` semua PO selain Rejected/Cancelled (`0026_dashboard_insights_v2.sql`). |
| K14 | Laporan requester | Requester bisa "Laporkan Tidak Sesuai" dari MR. GA memverifikasi, dan baru setelah itu qty berpindah ke retur. |

---

## 1. Konsep: datang ≠ diterima

Setiap barang yang datang dipisah menjadi **diterima sesuai** dan **ditolak**. Qty yang ditolak:
- **tidak** dihitung diterima, jadi item MR tidak maju ke "Diterima GA" dan tidak terkirim ke requester;
- **tetap** dihitung ter-PO (vendor masih berutang), jadi Purchasing tidak bisa membuat PO dobel sebelum retur diputuskan;
- membuka **kasus retur** yang punya pemilik, status, bukti, dan akhir yang jelas.

```
Barang datang ─► Checklist: [sesuai] + [ditolak + alasan + foto]
                                         │
                                         ▼
                              Kasus Retur (per baris PO)
          ┌──────────────────────────────┼──────────────────────────────┐
   Terima pengganti               Terima apa adanya                   Tutup qty
 (vendor kirim ulang)     (requester setuju; salah barang =       (vendor tidak kirim)
                                 konversi A → B)                         │
          │                              │                 ┌─────────────┴─────────────┐
          │                              │            Pesan ulang dari MR      Batalkan dari MR
          │                              │            (item balik Open 2)   (qty MR turun, budget
          │                              │                                   estimasi kembali)
          └──────────────┬───────────────┘                         │
                         │                     Uang: refund / potong tagihan / kerugian (approval)
                         ▼                                         │
      Barang salah fisik: diserahkan ke vendor / dicatat tidak dikembalikan
                         ▼
                  Kasus SELESAI ──► PO dan MR lanjut ke akhir normal
```

---

## 2. Model qty (inti: tidak boleh selisih 1 qty pun)

### 2.1 Buku qty per baris PO

| Simbol | Arti | Sumber |
|---|---|---|
| `O` | qty baris di PO | `items[i].qty` |
| `T` | qty ditutup lewat "Tutup Sisa PO" (sudah ada) | `closed_remainder.items` |
| `A` | qty **diterima sesuai**, termasuk pengganti yang sudah diterima | `receive_record.items[*].received_qty` |
| `Ro` | qty **retur terbuka**: masih utang vendor, belum ada hasil | Σ `open` kasus aktif di baris ini, disalin ke `purchase_orders.return_ledger` |
| `Rc` | qty **retur ditutup**: vendor tidak akan mengirim | Σ `qty_closed` kasus di baris ini, disalin ke `return_ledger` |
| `B` | belum datang | turunan |

Rumus:
- `B = O − T − Rc − A − Ro`
- **I1 (invarian baris):** `O, T, A, Ro, Rc, B ≥ 0`. Ini setara dengan `A + Ro + Rc + T + B = O`.
- **Target terima baris** = `O − T − Rc`
- **Baris lengkap (full match)** ⟺ `A = O − T − Rc`, yang berarti `Ro = 0` dan `B = 0`.
- **Qty ter-PO** (coverage ke MR) = `O − T − Rc`. `Ro` tetap dihitung ter-PO.
- **Qty yang boleh dikonfirmasi requester** dari baris ini = `O − T − Rc − Ro`. Barang retur tidak boleh "diterima" requester.

> ⚠️ "Tutup Sisa PO" menimpa `receive_record.ordered_qty := received_qty`. Helper ledger **wajib** memakai `O` dari `items` dan `T` dari `closed_remainder`, **tidak pernah** `ordered_qty` dari record. Kalau tidak, `T` terpotong dua kali.

### 2.2 Buku per kasus retur

**Kewajiban vendor (qty):**

| Simbol | Kolom | Arti |
|---|---|---|
| `R` | `qty_rejected` | qty yang ditolak saat kasus dibuat/diverifikasi |
| `Sg` | `qty_replaced` | pengganti yang diterima sesuai, pindah ke `A` |
| `Sa` | `qty_accepted_as_is` | diterima apa adanya (disetujui requester), pindah ke `A` (identitas sama) atau ke baris baru (konversi) |
| `C` | `qty_closed` | ditutup, pindah ke `Rc` |
| `open` | turunan | `R − Sg − Sa − C` |

**I2:** `Sg + Sa + C ≤ R`, sehingga `open ≥ 0`.

**Barang salah fisik** (terpisah dari kewajiban, karena pengganti bisa salah lagi):

| Simbol | Kolom | Arti |
|---|---|---|
| `Gin` | `wrong_in` | `R` ditambah Σ qty yang salah lagi di kiriman pengganti |
| `Gret` | `wrong_returned` | diserahkan ke vendor (bukti serah terima) |
| `Gkeep` | `wrong_kept` | tidak dikembalikan, cukup dicatat (K6) |
| `Sa` | (sama dengan di atas) | unit salah yang akhirnya diterima apa adanya |
| `Gnow` | turunan | `Gin − Gret − Gkeep − Sa`: barang salah yang masih di tangan kita |

**I3:** `Gret + Gkeep + Sa ≤ Gin`, sehingga `Gnow ≥ 0`. Saat "terima apa adanya", `Sa_baru ≤ min(open, Gnow)`.

Rekap baris: `Ro(L) = Σ open` kasus aktif. `Rc(L) = Σ C` semua kasus selain yang Dibatalkan.

### 2.3 Dampak ke baris MR

Kasus menyimpan **`mr_order_index`**, ditentukan **sekali** saat kasus dibuat lewat `matchPoLinesToMrOrders`, persis seperti penerimaan. Jadi part kembar, part lama hasil Konversi Barang, dan baris `po_refs` tetap kena baris yang benar. Index aman karena baris MR baru selalu **ditambahkan di akhir** (tidak pernah disisipkan) dan edit baris MR dikunci selama retur aktif (K12).

Untuk baris MR `r`:
- `covered_r` (sudah ada: stok + breakdown PO + link manual) **otomatis turun** saat ada `C`, karena coverage baris PO = `O − T − Rc`.
- `accepted_r` = Σ `A` lintas PO (sudah ada: `fetchReceivedQtyByOrderIndex`).
- `retur_r` = Σ `open` kasus dengan `mr_order_index = r`.
- Sisa yang perlu di-PO = `getOrderRemainingQty` (sudah ada). Nilainya **naik sebesar C** saat Tutup + Pesan ulang.
- **Link manual:** kalau baris MR tersambung ke baris PO lewat `manual_po_links`, aksi yang mengurangi coverage (Tutup) **ikut mengurangi `qty` link manualnya sebesar C** di transaksi yang sama. Tanpa ini, coverage link manual tidak turun dan item tidak terbuka untuk pesan ulang. "Tutup Sisa" sekarang cuma memberi peringatan untuk kasus ini; retur harus menutupnya.

### 2.4 Aturan status item MR

Satu helper `resolveRowReceiveStatus` dipakai di **semua** jalur (checklist, terima pengganti, retur susulan, tutup, batal kasus). Untuk baris yang statusnya `Processing`, `Dikirim Vendor`, `Diterima GA`, `Pending BAST`, `Retur Vendor`, atau `PO Created` (legacy):

1. `accepted_r + stok_r ≥ qty_r` → `Diterima GA` (vendor Site: `Pending BAST`), seperti sekarang
2. selain itu, kalau `retur_r > 0` → **`Retur Vendor`**
3. selain itu → `Processing`, seperti sekarang

Khusus: retur susulan atau verifikasi laporan requester pada baris `On Delivery`/`Pending BAST` → baris jadi `Retur Vendor`. `delivery_info` tetap ada sebagai riwayat. Setelah pengganti diterima, baris kembali ke `Diterima GA` lalu dikirim ulang lewat alur biasa.

Level: tidak ada level baru. Tutup + Pesan ulang memakai `releaseMrItems` (dari `adminDocumentActionService.ts`, dipindah ke lib bersama), sehingga baris kembali ke `Open 2` dan statusnya `Processing`/`Pending`.

### 2.5 Batas input

Divalidasi di **4 lapis**: (1) UI meng-clamp input, (2) planner TS melempar error, (3) RPC memvalidasi I1–I3 di bawah row lock, (4) trigger di `purchase_orders` menolak tulisan dari jalur lain yang melanggar I1.

| Input | Batas |
|---|---|
| Checklist: **Diterima sesuai** (`A` baru, total) | `≥ A − ruang_r` (lihat bawah), dan `≤ O − T − Rc − Ro − R_baru` |
| Checklist: **Ditolak** (`R_baru`) | `≥ 0`, dan `A_baru + R_baru ≤ O − T − Rc − Ro` |
| **Retur susulan** / verifikasi laporan | `≤ min(A, ruang_r)` |
| **Terima pengganti** | `sesuai ≤ open`; `sesuai + salah lagi = qty datang` |
| **Terima apa adanya** | `≤ min(open, Gnow)` |
| **Tutup** | `≤ open` |
| **Serahkan ke vendor / dicatat tidak dikembalikan** | `≤ Gnow` |
| **Batalkan kasus** (salah input) | hanya kalau `Sg = Sa = C = 0`, `Gret = Gkeep = 0`, dan belum ada uang tercatat. Qty `R` kembali ke `A`. |
| **Refund "tutup"** | Σ `≤ V(C)` (§4.1) |
| **Potongan harga "apa adanya"** | Σ `≤ V(Sa)` |

**`ruang_r`** = qty yang boleh dikurangi dari "diterima" tanpa mengambil barang yang sudah dikonfirmasi requester, dihitung **per baris MR `r`** yang dirujuk baris PO itu:

```
ruang_r = accepted_r − (getRequesterReceivedQty(r) − stok_r)      (min 0)
```

Batasnya **harus per baris MR, bukan dari `allocations`**. Di alur normal (GA mencatat terima dulu, baru requester konfirmasi), `planRequesterReceipt` hanya menulis selisih ke PO, jadi `allocations` kosong walaupun requester sudah konfirmasi. Kalau batasnya diambil dari `allocations`, GA bisa meretur qty yang sudah dipegang dan dikonfirmasi requester. Rumus per baris MR benar untuk dua urutan itu: konfirmasi requester sebelum GA sudah ikut masuk `accepted_r` lewat alokasinya. Helper baru: `confirmedFloorByRow(orders)` dan `returnRoom(po, line, orders, receivedByIndex)`.

### 2.6 Desimal

Qty boleh desimal, jadi pakai `roundQty` (1e-6) dan `EPS = 1e-6` seperti `lib/requesterReceipt.ts`. Uang pakai `roundMoney` / `sumMoney` / `lineTotal` (`lib/money`).

---

## 3. Alur kasus retur

### 3.1 Sumber kasus

| Sumber | Siapa | Efek qty saat dibuat |
|---|---|---|
| **a. Checklist penerimaan** (kolom "Ditolak") | yang berhak isi checklist: GA; vendor Site: requester; admin | `R` dari barang yang baru datang. `A` tidak berubah. |
| **b. Retur susulan** (PO detail, per baris) | GA (Site: requester), admin | `A −= R`, `Ro += R`. Untuk barang yang terlanjur dicatat diterima. Menggantikan pemakaian "Unreceive PO" untuk kasus ini. |
| **c. Laporan requester** (MR detail, "Laporkan Tidak Sesuai") | requester MR | **Belum ada efek qty.** Status `Menunggu Verifikasi GA`. GA lalu **Verifikasi** (efeknya sama seperti b) atau **Tolak laporan** (alasan wajib, kasus jadi `Dibatalkan`). |

Setiap kasus menyimpan: alasan (`salah_barang` / `rusak` / `spek_beda` / `lainnya`), **barang yang sebenarnya datang** (teks; wajib untuk salah barang/spek beda), **foto (min. 1)**, dan catatan.

### 3.2 Aksi (semua berbasis qty, dicatat sebagai event)

| Aksi | Efek qty | Efek MR | Siapa |
|---|---|---|---|
| **Catat keputusan: vendor kirim pengganti** | tidak ada (label saja) | keterangan "menunggu pengganti" | Purchasing, Finance, GA, admin |
| **Terima pengganti** (`datang = sesuai + salah`) | `Sg += sesuai` → `A += sesuai`; `Gin += salah` | baris diresolve ulang (§2.4) | penerima checklist (GA / requester Site / admin) |
| **Ajukan terima apa adanya** | belum ada (pending) | kartu persetujuan muncul di MR requester | Purchasing, Finance, GA, admin |
| **Setujui terima apa adanya** | `Sa += q`; identitas sama → `A += q`. Konversi → **pecah** baris PO dan baris MR (§3.5) | baris diresolve / baris baru | requester MR (admin atas nama, alasan wajib) |
| **Tolak terima apa adanya** | tidak ada | kembali ke pilihan lain | requester MR |
| **Tutup qty** + pilih **Pesan ulang** / **Batalkan dari MR** | `C += q` → `Rc += q` | Pesan ulang: `releaseMrItems` (baris ke Open 2). Batalkan: `qty_r −= q` (`qty_before_close` diisi sekali), qty 0 → `Cancelled`, budget estimasi `q × estimasi_harga` kembali (maks. potongan bersih MR, mekanisme 0019). Link manual dikurangi `q` (§2.3). | Purchasing, Finance, GA, admin |
| **Barang salah: serahkan ke vendor** | `Gret += q` (bukti wajib) | tidak ada | GA (Site: requester), Purchasing, admin |
| **Barang salah: tidak dikembalikan** | `Gkeep += q` (alasan dan foto wajib) | tidak ada | GA (Site: requester), Purchasing, admin |
| **Catat uang kembali** (refund / potong tagihan / potongan harga) | tidak ada | tidak ada | Purchasing, Finance, GA, admin |
| **Ajukan kerugian** | tidak ada | keterangan di MR | Purchasing, Finance, GA, admin |
| **Setujui / tolak kerugian** | tidak ada | — | approver snapshot (paralel) lalu admin final |
| **Batalkan kasus** | `R` → `A` (lihat §2.5) | baris diresolve ulang | pelapor, GA, admin |

### 3.3 Status kasus

Kasus menampilkan **3 progres sekaligus** (Qty · Barang salah · Uang). Kolom `status` menyimpan yang paling mendesak (urutan prioritas) untuk filter dan list:

| Prioritas | Status | Kondisi |
|---|---|---|
| — | `Dibatalkan` | dibatalkan / laporan ditolak |
| 1 | `Menunggu Verifikasi GA` | sumber c, belum diverifikasi |
| 2 | `Menunggu Persetujuan Requester` | ada pengajuan "terima apa adanya" yang pending |
| 3 | `Menunggu Persetujuan Kerugian` | ada pengajuan kerugian yang pending |
| 4 | `Menunggu Keputusan` | `open > 0` dan belum ada keputusan |
| 5 | `Menunggu Pengganti` | `open > 0` dan keputusan = tukar |
| 6 | `Menunggu Refund` | uang belum beres (§4.2) |
| 7 | `Menunggu Pengembalian Barang` | `Gnow > 0` |
| 8 | `Selesai` | `open = 0`, `Gnow = 0`, uang beres, tidak ada yang pending. **Otomatis**, tidak ada tombol "Selesai". |

Status dihitung ulang di SQL (`_po_return_refresh`) setiap kali ada aksi, jadi tidak pernah basi.

### 3.4 Matriks peran

| Peran | Lapor / retur susulan | Verifikasi laporan | Keputusan, tutup, ajukan apa adanya | Terima pengganti | Setujui apa adanya | Barang salah | Uang kembali | Ajukan kerugian | Setujui kerugian |
|---|---|---|---|---|---|---|---|---|---|
| GA | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | — |
| Purchasing (dept `Purchasing`/`Procurement`) | — | — | ✅ | — | — | ✅ | ✅ | ✅ | — |
| Finance (dept `Finance`) | — | — | ✅ | — | — | — | ✅ | ✅ | — |
| Requester MR | Site: ✅ / laporan (c) | — | — | Site: ✅ | ✅ | Site: ✅ | — | — | — |
| Approver PO (snapshot) | — | — | — | — | — | — | — | — | ✅ paralel |
| Admin | ✅ | ✅ | ✅ | ✅ | ✅ atas nama | ✅ | ✅ | ✅ | ✅ final |

Matriks ini ditulis **sekali** di `lib/poReturn.ts` (`canDoReturnAction(profile, action, ctx)`) dan dicerminkan di RPC.

### 3.5 Konversi A → B saat "terima apa adanya" (salah barang)

Barang B wajib ada di master barang. Kalau belum ada, ajukan lewat "Request New Item" dulu. Untuk `q` unit:

| | `q < O_L` (sebagian) | `q = O_L` (seluruh baris) |
|---|---|---|
| **Baris PO L** | `L.qty −= q`. Baris baru `L'` (B, `qty = q`, **harga satuan = harga L**) **ditambahkan di akhir** `items`. Baris `L'` di receive_record: `ordered = received = q`. | identitas L diganti ke B di tempat (part/nama/uom), receive_record ikut |
| **Baris MR r** (`q < qty_r`) | `qty_r −= q`. Baris baru `r'` (B, `qty = q`, `estimasi_harga` = milik r, `po_refs = [PO]`, `split_from = {index r, part A, nama A, kode_retur}`) **ditambahkan di akhir** `orders` | — |
| **Baris MR r** (`q = qty_r`) | — | identitas r diganti ke B di tempat, plus `substitution_history` |
| **Uang** | total PO **tidak berubah** (harga sama). RPC menghitung ulang `computePoFinancials` dan **membatalkan transaksi** kalau `total_price` bergeser lebih dari 0,001. | sama |
| **Budget** | netral (estimasi total sama) | netral |

- `split_from` / `substitution_history` adalah field **baru**, sengaja **bukan** `conversion_history`. Kalau pakai `conversion_history`, `orderPartNumbers` ikut membawa part A ke `r'` dan bisa merebut coverage A milik `r` (lihat `buildPoQtyBreakdown` dan pool di `getReceiptItemStates`).
- Kasus menyimpan `po_line_index` dan `mr_order_index` baru untuk qty yang dipindah. Ledger baris L turun `q` di `O` sekaligus di `open`, jadi I1 tetap berlaku.
- Selisih harga B yang lebih murah: dicatat sebagai uang kembali bertujuan "potongan" (≤ `V(Sa)`).

---

## 4. Uang

### 4.1 Nilai

Nilai yang benar-benar dibayar ke vendor untuk `q` unit baris L, termasuk diskon, PPN, dan PPh secara proporsional. Ongkir tidak dialokasikan.

```
f    = (total_price − postage) / subtotal        (subtotal = 0 → f = 0)
V(q) = roundMoney(lineTotal(q, harga_L) × f)
```

`harga_L` dan `f` di-**snapshot** saat kasus dibuat (`unit_price`, `value_factor`), jadi nilainya stabil.

### 4.2 Uang kembali dan "uang beres"

Setiap entri `settlement` berisi: `kind` = `refund` (transfer masuk) / `potong_tagihan` (pelunasan dikurangi, untuk PO yang belum lunas) / `potongan` (diskon untuk barang apa adanya), `purpose` = `tutup` / `apa_adanya`, nominal, tanggal, **bukti wajib**, dan catatan.

- `F_tutup = Σ settlement purpose tutup`, dengan batas `≤ V(C)`
- `charged` = total kerugian yang sudah dibebankan ke budget (§4.3), setelah dikurangi pemulihan
- **Uang beres** ⟺ `V(C) − F_tutup − charged ≤ 0,001`

### 4.3 Kerugian dan approval

- **Ajukan kerugian** untuk selisih `L = V(C) − F_tutup − charged` (harus > 0). Isinya: **cost center beban** (default cost center MR; tampil sisa budget dan peringatan kalau budget jadi minus), alasan, dan bukti komunikasi vendor (wajib).
- Snapshot approver: dari `po.approvals` type Mengetahui / Menyetujui / Payment Approval, unik per `userid`. Lalu **admin** sebagai langkah final, yang baru aktif setelah semua approver setuju. Kalau PO tidak punya approver jenis itu, hanya admin.
- Satu approver menolak → pengajuan `rejected` (catatan wajib) dan kasus kembali `Menunggu Refund`. Pengajuan ulang membuat snapshot baru.
- Admin boleh memproses langkah approver yang macet (misal user nonaktif) dengan stempel `processed_by_admin`, sama seperti `lib/approvalOverride.ts`.
- Kalau qty yang ditutup bertambah setelah kerugian disetujui, `V(C)` naik dan uang kembali "belum beres". Selisihnya diajukan sebagai **pengajuan kerugian baru**, sehingga satu kasus bisa punya beberapa pengajuan.

### 4.4 Budget

Dieksekusi saat **admin final approve**, di transaksi yang sama:
`cost_centers.current_budget −= L` dan `cost_center_history` (`change_amount = −L`, `mr_id = NULL`, **`po_return_id`** = kasus, deskripsi `Kerugian retur RTR/… (PO …, MR …)`).

`mr_id` sengaja NULL. Trigger `handle_mr_budget_deduction` dan RPC Tutup Sisa menghitung "potongan bersih MR" dari `SUM(change_amount) WHERE mr_id = …`. Kalau kerugian ikut di situ, membatalkan MR akan ikut "mengembalikan" kerugian.

### 4.5 Pemulihan

Refund `purpose tutup` yang dicatat **setelah** ada `charged > 0` otomatis menjadi pemulihan: `charged −= min(nominal, charged)` dan budget dikembalikan ke cost center pengajuan **terbaru dulu** (LIFO), dengan history `+nominal` (`po_return_id` sama). Kasus yang sudah `Selesai` tetap bisa menerima pemulihan, dan statusnya tetap `Selesai`.

### 4.6 Akhir PO

- Status PO tetap lewat `deriveReceiveDrivenStatus`, tapi **full match dihitung dari ledger** (§2.1). Hasilnya `Partial Receive` selama ada `Ro` atau `B`, dan `Full Received` saat semua baris `A = O − T − Rc`.
- **Otomatis `Cancelled`** (alasan: `Seluruh barang diretur dan direfund penuh (RTR/…)`) hanya kalau semua ini terpenuhi: Σ`A` = 0 di semua baris, `B = Ro = T = 0`, semua kasus `Selesai`, dan `charged = 0` (uang kembali penuh). Kalau ada sedikit saja uang hilang, PO tetap aktif dengan label kerugian (K13).
- Total PO **tidak diubah** oleh refund. Laporan pengeluaran bersih di luar cakupan (§13).

---

## 5. Label dan keterangan

### 5.1 PO (dari `purchase_orders.return_summary`, tanpa join)

| Kondisi | Label (badge di samping status) | Warna |
|---|---|---|
| ada kasus aktif | `Retur Berjalan · n` | amber |
| ada pengajuan kerugian pending | `Menunggu Persetujuan Kerugian` | violet |
| `charged` total > 0 | `Kerugian Rp X` | red |
| semua kasus selesai tanpa kerugian | `Ada Riwayat Retur` | slate |

Badge bisa bertumpuk (misal Retur Berjalan + Kerugian). Tooltip: daftar kode retur dan statusnya. Badge muncul di: detail PO (header), list PO (`purchase-order/page.tsx`, `PoManagementClient`), `PoQuickViewDialog`, dan baris "PO Refs" di tracking MR. List PO dapat **filter "Ada Retur"** (`return_summary->>'active_count' > 0`).

### 5.2 MR

- **Banner** di detail MR kalau ada retur aktif: "1 barang sedang diretur ke vendor · lihat detail". Kalau ada kerugian: "Kerugian Rp X dibebankan ke CC Y (disetujui dd/mm)".
- **Status item** `Retur ke Vendor` (rose). Di bawahnya: `Retur 3 pcs · RTR/GMI/2026/0001 · Menunggu Pengganti →` (link ke kartu retur di PO).
- **Baris hasil konversi:** badge `Pengganti`, teks "menggantikan A (3 pcs) · RTR/…".
- **Tutup + Pesan ulang:** "3 pcs dipesan ulang (vendor PO/… tidak kirim) · RTR/…". `po_refs` memuat PO lama dan PO baru.
- **Tutup + Batalkan:** tampilan `qty_before_close` yang sudah ada ("10 → 7"), plus "3 pcs dibatalkan · RTR/…".
- **Kartu persetujuan** (khusus requester): "Purchasing menawarkan: terima 3 × B sebagai pengganti A [foto] · [Terima] [Tolak]".

### 5.3 Tracking, cetak, vendor

- **Tracking MR** (`lib/mrTracking.ts`): langkah GA caption `Tiba 7 · Retur 3` (partial, owner "Vendor & Purchasing"). Event retur dari `po_return_events` masuk timeline. `ITEM_RANK['Retur Vendor']` disamakan dengan `Dikirim Vendor`.
- **Tracking PO** (`lib/poTracking.ts`): langkah kedatangan memuat event retur.
- **Cetak PO:** baris `L'` diberi keterangan "(pengganti A, RTR/…)". BAST memakai nama baris B dan catatan "pengganti A".
- **Vendor:** di picker vendor form PO dan halaman vendor: `⚠ 3 retur · 1 kerugian Rp X (12 bulan terakhir)`.

---

## 6. Flow UI per layar

### 6.1 Checklist penerimaan (`ReceiveGoodsDialog` dirombak)

| Barang | Qty PO | Sudah diterima | Sedang retur | Ditutup | **Diterima sesuai** | **Ditolak** |
|---|---|---|---|---|---|---|

- `Ditolak > 0` → baris **expand inline**: alasan (segmented: Salah barang / Rusak / Spek beda / Lainnya), "Barang yang datang" (teks, opsional pilih master barang untuk memudahkan konversi nanti), foto (drop zone `use-file-drop`, min. 1), catatan.
- Clamp langsung per baris, dengan hint kecil "maks 3 (sisa yang ditunggu)". Kalau melanggar batas bawah konfirmasi requester: "2 pcs sudah dikonfirmasi requester".
- Ringkasan bawah berubah warna: `8 sesuai · 2 ditolak → 1 retur baru akan dibuat · PO tetap Partial Receive`.
- Tombol: `Submit Penerimaan` atau `Submit & Buat Retur`. Ada langkah konfirmasi berisi ringkasan kasus yang akan dibuat.

### 6.2 Kartu "Retur Barang" di detail PO (di atas tabel item)

Per kasus, kartu ringkas berisi:
- header: kode, barang, alasan, umur kasus, status
- thumbnail foto, teks "barang yang datang"
- **3 bar progres:** Qty (`3 ditolak → 2 diganti · 1 ditutup`), Barang salah (`3 di GA → 3 dikembalikan`), Uang (`Rp 450.000 ditutup · Rp 0 kembali · kerugian menunggu approval`)
- **satu tombol utama "Langkah berikutnya"** sesuai peran dan status (misal GA: "Terima Barang Pengganti"; Finance: "Catat Refund"; approver: "Tinjau Kerugian"). Aksi lain ada di menu "⋯".
- timeline event (collapsible).

### 6.3 Dialog aksi

- **Keputusan** (radio card dengan qty): "Vendor kirim pengganti" / "Terima apa adanya" / "Tutup qty". Tiap kartu menjelaskan efeknya dalam bahasa biasa, misal: "Item di MR tetap menunggu barang pengganti, tidak bisa dibuatkan PO lain".
- **Terima pengganti:** qty datang, sesuai, salah lagi (+foto kalau ada yang salah). Preview: "A baris ini 7 → 9, retur tersisa 1".
- **Terima apa adanya:** qty, untuk salah barang pilih barang B (`searchBarang`), catatan selisih harga. **Preview diff:** "PO: A 10 → A 7 + B 3 · MR: A 10 → A 7 + B 3 · Total PO tetap Rp …". Setelah submit, menunggu requester.
- **Tutup qty:** qty, lalu pilih "Pesan ulang dari MR yang sama" / "Batalkan dari MR (budget estimasi kembali Rp …)". Info uang: "Nilai qty ditutup Rp V. Catat refund/potong tagihan atau ajukan kerugian."
- **Catat uang kembali:** jenis, nominal (`CurrencyInput`), tanggal, bukti (wajib). Kalau sudah ada kerugian, teks berubah jadi "Pemulihan: kerugian turun Rp …, budget CC Y kembali Rp …".
- **Barang salah:** "Serahkan ke vendor" (qty, tanggal, bukti serah terima / resi) atau "Tidak dikembalikan" (qty, alasan, foto).
- **Ajukan kerugian:** rincian `V(C) − F = L`, cost center (combobox, default cost center MR, tampil sisa budget dan peringatan minus), alasan, bukti vendor, preview daftar approver dan admin.
- **Tinjau kerugian (approver/admin):** ringkasan kasus, bukti, setujui/tolak (catatan wajib kalau tolak). Admin melihat status approver lain dan tombol final yang terkunci sampai semua setuju.

### 6.4 Detail MR
Banner, keterangan per baris, kartu persetujuan "apa adanya" (requester), dan tombol **"Laporkan Tidak Sesuai"** di baris berstatus `Diterima GA` / `On Delivery` / `Pending BAST` (qty ≤ yang belum dikonfirmasi requester, alasan, foto).

### 6.5 Halaman `/retur-barang` (menu baru: Purchasing, GA, Finance, admin)
Tabel berisi kode, PO, MR, vendor, barang, qty (ditolak / selesai), status, kerugian, dan umur. Filter: status, vendor, company, "butuh tindakan saya". Klik baris membuka kartu retur di PO.

### 6.6 Approval & Validation
Section baru **"Persetujuan Kerugian Retur"**, berisi pengajuan di mana user ada di snapshot dengan status pending (admin: yang siap final).

---

## 7. Database: `supabase/migrations/0034_po_returns.sql` (idempotent)

### 7.1 Tabel

**`po_returns`**: id, `kode_retur` (unique, `RTR/<company>/<YYYY>/<0001>` dari tabel counter), `po_id`, `mr_id`, `vendor_id` (dari `vendor_details.vendor_id`), `company_code`, `po_line_index`, `mr_order_index`, snapshot `part_number` / `part_name` / `uom` / `unit_price` / `value_factor`, `reason`, `received_item_desc`, `note`, `attachments` jsonb, `source` (`checklist` / `susulan` / `laporan_requester`), `verified` bool, `decision` (`tukar` / null), qty (`qty_rejected`, `qty_replaced`, `qty_accepted_as_is`, `qty_closed`), fisik (`wrong_in`, `wrong_returned`, `wrong_kept`), uang (`settled_tutup`, `settled_potongan`, `loss_charged`), `pending_accept` jsonb (pengajuan apa adanya), `status`, `version` int (optimistic lock), `created_by`, `created_at`, `updated_at`, `closed_at`.
CHECK di level tabel: semua qty ≥ 0; `qty_replaced + qty_accepted_as_is + qty_closed ≤ qty_rejected`; `wrong_returned + wrong_kept + qty_accepted_as_is ≤ wrong_in`.

**`po_return_events`**: id, `return_id`, `type`, `qty`, `amount`, `payload` jsonb, `attachments` jsonb, `note`, `actor_id`, `actor_name`, `created_at`. Append-only.

**`po_return_settlements`**: id, `return_id`, `kind`, `purpose`, `amount`, `paid_at`, `attachments`, `note`, `is_recovery` bool, `recorded_by`, `created_at`.

**`po_return_loss_requests`**: id, `return_id`, `amount`, `cost_center_id`, `reason`, `attachments`, `approvals` jsonb (format `Approval`, langkah admin terakhir), `status` (`pending` / `approved` / `rejected`), `charged_at`, `created_by`, `created_at`. Index GIN di `approvals` untuk query "pending saya".

**Kolom baru:**
- `purchase_orders.return_ledger` jsonb: `[{line_index, part_number, open_qty, closed_qty}]`. **Selalu diturunkan dari `po_returns`** oleh `_po_return_refresh`, tidak pernah dikirim klien.
- `purchase_orders.return_summary` jsonb: `{active_count, total_count, pending_loss_count, loss_charged}`.
- `cost_center_history.po_return_id` bigint null FK.

### 7.2 Fungsi

- `_po_return_refresh(p_po_id)`: hitung ulang `status` tiap kasus PO, lalu bangun ulang `return_ledger` dan `return_summary`. Dipanggil di akhir **setiap** RPC.
- `_mr_budget_refund(p_mr_id, p_amount, p_actor, p_desc)`: loop refund estimasi yang diekstrak dari 0019 (dipakai Tutup + Batalkan).
- `po_return_submit_checklist(p_po jsonb, p_rejections jsonb)`: tulis `receive_record` dan buat kasus secara atomik. `p_po`: id, `expected_status`, `expected_receive_record`, `receive_record`, `status`, `full_received_at`. Memvalidasi I1 per baris dengan ledger yang ada.
- `po_return_report(p_mr_id, p_order_index, p_po_id, p_qty, p_reason, p_desc, p_attachments)`: laporan requester (tanpa efek qty).
- `po_return_action(p_return_id, p_expected_version, p_action, p_data jsonb, p_mr jsonb, p_po jsonb)`: dispatcher untuk `verify_report`, `reject_report`, `late_return` (susulan dibuat lewat `p_data.po_line_index`, tanpa `p_return_id`), `cancel`, `set_decision`, `receive_replacement`, `request_accept`, `decide_accept`, `close_qty`, `wrong_goods`, `add_settlement`, `submit_loss`, `decide_loss`. Setiap cabang melakukan: cek peran (cermin §3.4), `FOR UPDATE` (PO lalu MR lalu kasus, urutan konsisten dengan 0018), cek `version` / `expected_status` / `expected_orders` (`DOC_CHANGED`), validasi I1–I3 dan batas §2.5, lalu tulis event, ledger, `receive_record` (perubahan `A` dihitung di SQL lewat `jsonb_set` pada index record yang sesuai), `orders` MR (dari planner klien, dicek `expected_orders`), status PO (dari planner, dicek `expected_status`), budget, kemudian `_po_return_refresh`.
- Semua RPC: `security definer`, `set search_path = public`, `set_config('app.po_return','on',true)` di awal, `grant execute ... to authenticated`.

### 7.3 Trigger guard `guard_po_return_ledger` (BEFORE UPDATE `purchase_orders`)

Diperlukan karena RLS PO terbuka untuk semua user terautentikasi (`0001_baseline.sql`), jadi tulisan klien lain harus dijaga di database.

Kalau `current_setting('app.po_return', true)` ≠ `'on'`:
1. `return_ledger` / `return_summary` berubah → tolak.
2. `items` berubah dan `return_ledger` tidak kosong → tolak ("Item PO terkunci karena punya riwayat retur").
3. `receive_record` jadi NULL dan `return_ledger` tidak kosong → tolak (Unreceive, hapus bukti requester).
4. `receive_record` berubah → untuk tiap baris di ledger cek `received_qty ≤ O − T − closed_qty − open_qty`. Index record = urutan baris ber-`part_number` di `items`.

Trigger ringan di `material_requests`: kalau MR punya kasus aktif, tolak perubahan `orders` yang **mengurangi jumlah baris** atau **mengganti `part_number`** baris yang dirujuk kasus aktif, kecuali dalam konteks RPC.

### 7.4 RLS dan notifikasi

- `po_returns*`: SELECT untuk `authenticated` (mengikuti PO yang terbuka). **Tanpa** policy insert/update/delete, karena semua tulisan lewat RPC.
- Tipe notifikasi baru: `po_return_created`, `po_return_reported`, `po_return_decision`, `po_return_accept_requested`, `po_return_accept_decided`, `po_return_replacement_received`, `po_return_qty_closed`, `po_return_settlement`, `po_return_loss_requested`, `po_return_loss_ready_admin`, `po_return_loss_decided`, `po_return_done`. Didaftarkan ke kategori di `notifications/page.tsx`.

---

## 8. Kode: file baru

| File | Isi |
|---|---|
| `lib/poReturn.ts` | Fungsi murni, **satu-satunya sumber rumus**: tipe, konstanta (alasan, status, label, warna), `poLineLedger(po)` → per baris `{O, T, A, Ro, Rc, B, coverage, confirmable, isFull}`, `isPoFullMatch(po)`, `confirmedFloorByRow`, `returnRoom`, `allocateValue(po, line, q)`, `deriveCaseProgress(case)`, `resolveRowReceiveStatus`, `canDoReturnAction`, dan planner per aksi (`planChecklist`, `planLateReturn`, `planReplacement`, `planAcceptAsIs` termasuk split, `planCloseQty`, `planCancelCase`) yang mengembalikan payload RPC (`orders`, `expected_orders`, status PO) atau melempar error yang jelas. |
| `lib/mrRelease.ts` | `releaseMrItems`, `mrStatusAfterRelease`, `coveredQtyByIndex` yang **dipindah** dari `adminDocumentActionService.ts` supaya dipakai bersama. |
| `services/poReturnService.ts` | fetch (per PO, per MR, list dan filter, pending approval saya, statistik vendor), pemanggil RPC, notifikasi, `logActivity` ke PO dan MR. |
| `components/po-return/*` | `ReturnBadges`, `ReturnSection`, `ReturnCaseCard`, `ReturnTimeline`, dialog: `DecisionDialog`, `ReceiveReplacementDialog`, `AcceptAsIsDialog`, `AcceptDecisionCard`, `CloseQtyDialog`, `SettlementDialog`, `WrongGoodsDialog`, `LossRequestDialog`, `LossReviewDialog`, `LateReturnDialog`, `ReportMismatchDialog`. |
| `app/(With Sidebar)/retur-barang/page.tsx` | halaman list (§6.5) |

---

## 9. Kode: perubahan file yang ada (checklist titik sentuh)

**Tipe dan enum**
- `type/enum.ts`: `MR_ITEM_STATUSES.RETUR_VENDOR = "Retur Vendor"`, label "Retur ke Vendor", warna rose. `PO_RETURN_*` dan konstanta label/warna badge.
- `type/index.ts`: `MrItemStatus` ditambah `"Retur Vendor"`. `Order.split_from?`, `Order.substitution_history?`. `PurchaseOrder*.return_ledger?` / `return_summary?`. Tipe `PoReturn*`, notifikasi.

**Qty (wajib semua, kalau satu terlewat ada celah)**
- `lib/requesterReceipt.ts`: `PO_RECEIPT_COLUMNS` ditambah `return_ledger`. `ReceiptPo` ditambah field yang sama. `buildPoLines` memakai `poLineLedger`: `coverage = O − T − Rc`, field baru `openReturn`, kapasitas alokasi requester `= ordered − received − openReturn − Rc`. Pool `getReceiptItemStates` memakai `coverage − openReturn`. `RECEIPT_ELIGIBLE_STATUSES` ditambah `Retur Vendor`. `buildPoUpdate` dan `planRemoveReceiptAttachment` memakai `isPoFullMatch`.
- `services/purchaseOrderService.ts`: `buildPoQtyBreakdown` mengurangi `Rc`. `PoForBreakdown` ditambah `return_ledger`. Select di `fetchPoQtyBreakdownForMr`, `fetchMrsForPoPicker`, dan `fetchReceivedQtyByOrderIndex` ditambah `return_ledger` (yang terakhir juga mengembalikan `openReturnByIndex`). `submitReceiveRecord` menerima `rejections`: kalau ada, lewat `po_return_submit_checklist`; batas §2.5; status baris lewat `resolveRowReceiveStatus`; guard status ditambah `Retur Vendor`; `is_full_match` lewat ledger.
- `services/adminDocumentActionService.ts`: `PO_COLUMNS` ditambah `return_ledger, return_summary`. `toBreakdownPo` membawa ledger. `planPoClose`: sisa = `O − T − Rc − A` dan **blok kalau `Ro > 0`**. `isPoFullyReceived` lewat ledger. Blocker baru (§10). Import helper dari `lib/mrRelease.ts`.
- `services/mrPoSyncService.ts`: `planMrSyncForPoEdit` blok kalau `return_ledger` tidak kosong. `planMrEditAgainstPos` blok untuk baris dengan kasus aktif.
- `lib/mrTracking.ts`: `PO_TRACKING_COLUMNS` (lewat `PO_RECEIPT_COLUMNS`), `ITEM_RANK`, caption langkah GA, event retur (parameter opsional `returns`).
- `lib/poTracking.ts`: line view memuat retur, event retur.

**Daftar status yang di-hardcode** (tambah `Retur Vendor` sesuai makna):
- `ADVANCED_ITEM_STATUSES` di `material-request/[id]/page.tsx` **dan** `purchase-order/[id]/page.tsx` (supaya sinkron link manual tidak memundurkannya)
- `dashboard/page.tsx` `PIPELINE_STAGES`: tambahkan setelah `Dikirim Vendor`
- `dokumentasi/_components/docs-data.tsx`: dokumentasi status
- Cek ulang `services/approvalService.ts:417` dan `services/mrService.ts` (`CLOSED_ORDER_STATUSES`: **jangan** ditambah, karena retur belum selesai)

**UI**
- `purchase-order/[id]/ReceiveGoodsDialog.tsx`: rombak §6.1, prop baru `ledger` dan `allocatedByLine`.
- `purchase-order/[id]/page.tsx`: badge, `ReturnSection`, prop untuk dialog, `handleSubmitReceive` meneruskan `rejections`, tombol "Retur Susulan" per baris, banner "item PO terkunci" di tombol edit.
- `material-request/[id]/page.tsx`: banner, keterangan per baris, `AcceptDecisionCard`, `ReportMismatchDialog`.
- `mr-management/edit/[id]/page.tsx`: Konversi Barang diblok untuk baris dengan kasus aktif.
- `purchase-order/edit/PoEditForm.tsx` dan `po-management/edit/[id]`: item read-only kalau ada `return_ledger`.
- `purchase-order/page.tsx`, `po-management/PoManagementClient.tsx`, `po-management/PoQuickViewDialog.tsx`: badge dan filter "Ada Retur".
- `purchase-order/create` (picker vendor) dan `vendor` page: indikator vendor.
- `approval-validation/page.tsx`: section kerugian retur.
- `lib/sidebar/nav-config.ts`: menu "Retur Barang".
- `purchase-order/[id]/PaginatedPrintDocument.tsx`: keterangan baris pengganti.
- `notifications/page.tsx`: tipe baru.

---

## 10. Guard: interaksi dengan fitur lain

| Fitur | Kondisi | Perilaku |
|---|---|---|
| Edit item PO (form approver/admin) | PO punya `return_ledger` | item read-only + trigger (K12) |
| Tutup Sisa PO | ada kasus aktif di PO | blok: "Selesaikan retur dulu" |
| Tutup Sisa PO | retur sudah selesai | sisa = `O − T − Rc − A` (bukan `ordered − received`) |
| Unreceive PO | PO punya riwayat retur | blok (pakai Retur Susulan / Batalkan Kasus) |
| Unpay PO | PO punya riwayat retur | blok |
| Batalkan PO / Batalkan MR / Tutup Sisa MR | ada kasus aktif | blok |
| Konversi Barang / edit baris MR | baris punya kasus aktif | blok + trigger MR |
| Edit checklist penerimaan | — | batas §2.5 (tidak di bawah konfirmasi requester, tidak melewati `O − T − Rc − Ro`) |
| Konfirmasi requester / scan QR BAST | baris punya `Ro` | qty retur tidak bisa diambil (pool `coverage − Ro`) |
| Hapus bukti konfirmasi requester | PO punya ledger | tidak boleh membuat `receive_record` NULL (trigger) |
| Kirim ke Requester (GA) | baris `Retur Vendor` | tidak terdaftar (hanya `Diterima GA`), sama seperti item parsial sekarang |
| Buat PO baru dari MR (pesan ulang) | — | sisa qty dari `getOrderRemainingQty`, sudah benar karena coverage turun sebesar `Rc` |

---

## 11. Urutan implementasi (1 sesi)

1. **Migrasi 0034:** tabel, kolom, counter kode, `_po_return_refresh`, `_mr_budget_refund`, ketiga RPC, kedua trigger, RLS.
2. **`lib/poReturn.ts` + `lib/mrRelease.ts`:** ledger, nilai, progres, resolver status, matriks peran, planner. Ditambah skrip cek skenario murni di scratchpad yang menjalankan matriks §12 terhadap planner, sebelum menyentuh UI.
3. **Sambungkan ledger ke hitungan qty yang ada** (§9 "Qty"). Setelah langkah ini, PO tanpa retur harus berperilaku **persis sama** seperti sebelumnya: ledger kosong berarti `Ro = Rc = 0`.
4. **Enum/tipe dan daftar status hardcode.**
5. **`services/poReturnService.ts`** + notifikasi + activity log.
6. **UI:** checklist → kartu retur PO dan dialog → MR (banner, keterangan, kartu persetujuan, laporan) → approval kerugian → halaman list → badge list PO dan filter → indikator vendor → tracking → cetak.
7. **Guard** (§10) di admin actions, form edit, dan Konversi Barang.
8. **QA** dengan matriks §12 di database dev, lalu `npm run build` dan lint.

---

## 12. Skenario uji (angka yang diharapkan)

Basis: MR baris A qty 10 (estimasi Rp 100.000/pcs), PO1 baris A qty 10 @ Rp 100.000, `f = 1,11` (PPN 11%, tanpa diskon/PPh/ongkir). PO sudah lunas.

| # | Skenario | Langkah | PO1 baris A (`A/Ro/Rc/B`) dan status | MR baris | Uang / budget |
|---|---|---|---|---|---|
| 1 | Tukar | datang 10: 7 sesuai, 3 salah. Serahkan 3 ke vendor. Pengganti 3 sesuai | `7/3/0/0` Partial + `Retur Berjalan` → `10/0/0/0` **Full Received** + `Ada Riwayat Retur` | `Retur Vendor` → `Diterima GA` | — |
| 2 | Pengganti salah lagi | #1 tapi pengganti: 2 sesuai, 1 salah | `9/1/0/0`; `Gin=4, Gret=3, Gnow=1` | `Retur Vendor` | — |
| 3 | Refund penuh + pesan ulang | 3 ditolak → Tutup 3 (pesan ulang) → refund Rp 333.000 → serahkan barang. PO2 A 3 dibuat dan diterima | `7/0/3/0` **Full Received** | coverage 7, sisa 3 → Open 2 → PO2 → 10 diterima → `Diterima GA` | `V(3)=333.000`, uang beres, budget tetap |
| 4 | **Tanpa refund + pesan ulang** (kasus user) | #3 tanpa refund → ajukan kerugian Rp 333.000 (CC dipilih) → 3 approver + admin setuju | `7/0/3/0` Full Received + `Kerugian Rp 333.000` | sama dengan #3 | budget CC −333.000 (history `po_return_id`, `mr_id` NULL) |
| 5 | Tanpa refund + batalkan | 3 ditolak → Tutup 3 (batalkan) → kerugian disetujui | `7/0/3/0` Full Received + Kerugian | qty 10 → 7 (`qty_before_close` 10), `Diterima GA` | budget +300.000 (estimasi) −333.000 (kerugian) = bersih −33.000 |
| 6 | Konversi sebagian | 3 salah barang (B) → terima apa adanya 3 sebagai B, requester setuju | PO1: A `7/0/0/0` + B baru `3/0/0/0` → Full Received, total PO **tetap** | MR: A qty 7 + baris B qty 3 (`split_from`) → keduanya `Diterima GA` | netral |
| 7 | Konversi seluruh baris | 10 datang semua B → terima apa adanya 10 | baris A berubah jadi B di tempat `10/0/0/0` | baris berubah jadi B di tempat + `substitution_history` | netral |
| 8 | Retur susulan | sudah diterima 10 (`Diterima GA`), ternyata 2 rusak → susulan 2 | `10/0/0/0` Full → `8/2/0/0` **Partial Receive** (`full_received_at` dikosongkan) | `Diterima GA` → `Retur Vendor` | — |
| 9 | Laporan requester | 10 dikirim (`On Delivery`), requester konfirmasi 8 dan lapor 2 → GA verifikasi → pengganti 2 → kirim → konfirmasi 2 | `8/2/0/0` → `10/0/0/0` | `Retur Vendor` (requester pegang 8) → `Diterima GA` → `On Delivery` → `Completed` | — |
| 10 | Batas konfirmasi requester | #9: GA coba susulan 3 (alur normal: GA catat dulu, `allocations` kosong) | **ditolak**, maks 2 (`ruang_r` = 10 − 8) | — | — |
| 11 | Pemulihan | #4 lalu vendor refund Rp 166.500 | tetap | tetap | `charged` 333.000 → 166.500, budget +166.500, label `Kerugian Rp 166.500` |
| 12 | Batalkan kasus | GA salah tolak 3 → batalkan kasus | `7/3/0/0` → `10/0/0/0` Full | `Retur Vendor` → `Diterima GA` | — |
| 13 | Semua salah + refund penuh | datang 10 salah semua → Tutup 10 (pesan ulang) → refund Rp 1.110.000 → serahkan 10 | `0/0/10/0` → PO **Cancelled otomatis** | baris balik Open 2 → PO baru | uang beres, tanpa kerugian |
| 14 | Kerugian ditolak | #4, 1 approver tolak | — | — | kasus kembali `Menunggu Refund`, budget tidak berubah |
| 15 | Part kembar di MR | MR baris 1 A 5 + baris 2 A 5 (PO1 A 5 + PO2 A 5); retur di PO2 | ledger hanya kena PO2 | hanya baris 2 yang `Retur Vendor` (`mr_order_index` dari `po_refs`) | — |
| 16 | Link manual | baris MR X tertaut manual ke PO1 baris Y (5), Tutup 2 (pesan ulang) | `Rc = 2` | `manual_po_links.qty` 5 → 3, sisa 2 → Open 2 | — |
| 17 | Qty desimal | 2,5 kg datang, 0,75 ditolak | `1,75/0,75/0/0` tanpa sampah float | — | — |
| 18 | Konkurensi | dua user memproses kasus yang sama bersamaan | yang kedua gagal: "Data retur sudah berubah, muat ulang" | — | — |
| 19 | Tulisan liar | klien lama/lain mencoba set `receive_record` A = 10 saat `Ro = 3` | **ditolak trigger** | — | — |
| 20 | PO tanpa retur | alur biasa end-to-end | identik dengan perilaku sekarang | identik | identik |

---

## 13. Di luar cakupan / catatan

- **Klaim garansi** setelah requester konfirmasi atau BAST (K11).
- **Over-delivery** (vendor mengirim lebih dari PO).
- **Laporan pengeluaran bersih** (total PO dikurangi refund). Dashboard tetap memakai `total_price`, sama seperti Tutup Sisa sekarang.
- Barang salah yang tidak dikembalikan **tidak** masuk Stok GA (K6).
- Item PO **tanpa `part_number`** sejak awal tidak ikut checklist, jadi juga tidak bisa diretur.
- Pengiriman ulang ke requester setelah retur **menimpa** `delivery_info` (`qty_sent` = kiriman terbaru), sesuai perilaku `sendItemsToRequester`. Jejak kiriman pertama tetap ada di activity log.
- Baris `Retur Vendor` yang sebagian qty-nya sudah di GA menunggu sampai seluruh qty lengkap sebelum bisa "Kirim ke Requester". Ini perilaku item parsial yang sudah ada, tidak diubah di sini.
