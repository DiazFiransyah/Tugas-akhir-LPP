# OptiProd LP: Sistem Perencanaan Produksi dengan Linear Programming

Aplikasi web berbasis Node.js untuk menentukan jumlah produksi beberapa produk agar keuntungan maksimal dengan batas sumber daya (jam mesin, tenaga kerja, bahan baku, dan sebagainya). Hasil perhitungan juga bisa dijelaskan oleh AI (Gemini) dalam bahasa Indonesia yang sederhana.

Proyek Besar (pengganti UAS) mata kuliah **Logika Pemrograman**, Program Studi Teknik Industri, UPN "Veteran" Jakarta.

## Fitur

- Optimasi produksi dengan **Linear Programming** untuk 1 sampai banyak produk (n variabel) menggunakan **Two-Phase Simplex**. Aplikasi menampilkan grafik daerah layak dan tabel titik pojok (aturan Cramer). Untuk 3 produk atau lebih, grafik dan tabel berupa irisan bidang 2D dengan sumbu yang bisa dipilih, sedangkan produk lainnya dikunci pada nilai optimal.
- Metode **Integer Programming** (jumlah produksi harus bilangan bulat) dengan **Branch and Bound** di atas Simplex.
- Analisis sumber daya: pemakaian, sisa (slack), persentase pemakaian, dan penanda bottleneck.
- CRUD lengkap untuk skenario produksi (tambah, lihat, ubah, hapus).
- Riwayat aktivitas yang disimpan dalam file JSON.
- Penjelasan hasil oleh **AI (Gemini API)** di halaman hasil.
- Halaman **Tentang Tim** berisi anggota pengembang.

## Anggota Tim

| Nama | NIM |
| --- | --- |
| Bagas Christian Manalu | 2610312062 |
| Diaz Firansyah | 2610312044 |
| Ridwan Nur Hidayat | 2610312036 |

## Teknologi

| Bagian | Teknologi |
| --- | --- |
| Server | Node.js, Express |
| Tampilan | EJS dengan template inheritance (`layout.ejs`), Bootstrap, Chart.js |
| Database | SQLite dengan Sequelize ORM |
| AI | Gemini API (Google) |

## Cara Instalasi dan Menjalankan

Syarat: Node.js versi 18 atau lebih baru (cek dengan `node -v`) dan koneksi internet.

1. Buka terminal di folder proyek ini.
2. Install dependency:
   ```
   npm install
   ```
3. (Untuk fitur AI) Salin `.env.example` menjadi `.env`, lalu isi API key:
   ```
   GEMINI_API_KEY=isi_api_key_kamu
   ```
   API key dibuat di https://aistudio.google.com. Langkah ini boleh dilewati. Tanpa API key, tombol penjelasan tetap jalan, tapi memakai penjelasan otomatis biasa dan diberi label "tanpa AI".
4. Jalankan aplikasi:
   ```
   npm start
   ```
5. Buka `http://localhost:3000` di browser.

Database SQLite (`data/production_lp.sqlite`) dan satu skenario contoh dibuat otomatis saat pertama kali dijalankan. Untuk ganti port di Windows: `set PORT=3001 && npm start`.

Halaman Bootstrap dan Chart.js dimuat dari CDN, jadi komputer perlu terhubung ke internet agar tampilan lengkap.

## Cara Memakai

1. Di halaman **Beranda**, klik **Hitung Optimasi Baru**.
2. Isi judul, pilih metode (Linear Programming atau Integer Programming), isi nama dan keuntungan tiap produk, lalu isi kendala sumber daya.
3. Simpan. Aplikasi menampilkan jumlah produksi optimal, keuntungan maksimum, grafik, dan analisis sumber daya.
4. Klik **Jelaskan dengan AI** untuk meminta penjelasan hasil. Penjelasan disimpan di database.
5. Gunakan tombol **Edit Parameter** untuk mengubah data, atau hapus skenario dari Beranda.

Contoh uji: maksimasi Z = 5X₁ + 4X₂ dengan kendala 6X₁ + 4X₂ ≤ 24 dan X₁ + 2X₂ ≤ 6.
Linear Programming menghasilkan X₁ = 3, X₂ = 1,5, Z = 21. Integer Programming menghasilkan X₁ = 4, X₂ = 0, Z = 20.

## Struktur Folder

```
app.js                        Titik masuk aplikasi, data awal, migrasi kolom
config/database.js            Koneksi Sequelize (SQLite)
config/team.js                Data anggota tim untuk halaman Tentang Tim
models/                       Scenario, Constraint, dan relasinya
controllers/                  ProductionController
routes/                       Daftar route
services/
  LinearProgrammingSolver.js    Class solver (inheritance dan polymorphism)
  FileLoggerService.js          Riwayat aktivitas ke file JSON (async)
  AIExplanationService.js       Pemanggilan Gemini API (async)
views/                        layout, home, form, results, about (EJS)
public/css/                   Gaya tampilan
data/                         Database SQLite dan activity_logs.json
```

## Algoritma Matematis (CPMK-1)

Model: maksimasi **Z = c₁X₁ + c₂X₂ + ... + cₙXₙ** dengan kendala **aᵢ₁X₁ + ... + aᵢₙXₙ ≤ bᵢ** dan **Xⱼ ≥ 0**.

- **Two-Phase Simplex:** tabel simplex dibentuk dari kendala, lalu dipivot sampai optimal. Fase I mencari solusi awal yang layak, Fase II memaksimalkan fungsi tujuan. Aplikasi mendeteksi status `Optimal`, `Unbounded`, dan `Infeasible`.
- **Titik pojok dan aturan Cramer (2 produk):** perpotongan dua garis kendala dihitung dengan determinan, lalu tiap titik layak dievaluasi nilai Z-nya sebagai pembanding.
- **Branch and Bound (Integer):** jika solusi LP berisi pecahan, masalah dibagi menjadi dua cabang dengan batas bawah dan batas atas bilangan bulat, lalu dicari nilai Z terbaik.
- **Analisis slack:** slack = b − pemakaian. Sumber daya dengan slack 0 disebut bottleneck.

## Penerapan OOP

```
LinearProgrammingSolver            class induk (Simplex, analisis, hasil)
  └── IntegerProgrammingSolver       extends, override solve() dengan Branch and Bound
SolverFactory                      memilih class solver sesuai pilihan pengguna
ConstraintEntity                   satu kendala sumber daya
```

- **Inheritance:** `IntegerProgrammingSolver` mewarisi seluruh method `LinearProgrammingSolver`.
- **Polymorphism:** `solve()` di-override. Controller cukup memanggil `solver.solve()` tanpa tahu class mana yang berjalan.
- Class lain: `ProductionController`, `FileLoggerService`, `AIExplanationService`.

## Penerapan Promise / Async-Await

- Query Sequelize: `findAll`, `findByPk`, `create`, `update`, `destroy`.
- Baca dan tulis file JSON riwayat aktivitas dengan `fs.promises`.
- Beranda menjalankan query database dan pembacaan file secara paralel dengan `Promise.all`.
- Pemanggilan Gemini API dengan `fetch` dan `await`, dilengkapi timeout 30 detik.

## Database (Sequelize)

Relasi **one-to-many**: satu `Scenario` memiliki banyak `Constraint`.

| Tabel | Kolom |
| --- | --- |
| scenarios | id (PK), title, description, products, optimalValues, maxProfit, status, solverType, aiExplanation, aiSource, createdAt, updatedAt |
| constraints | id (PK), scenarioId (FK), resourceName, coefficients, rhsLimit, unit, createdAt, updatedAt |

Kolom `products`, `optimalValues`, dan `coefficients` menyimpan array dalam format JSON.

## Pemenuhan CPL dan CPMK

| Capaian | Bukti pada aplikasi |
| --- | --- |
| CPMK-1 (algoritma matematis) | Two-Phase Simplex, aturan Cramer, Branch and Bound, analisis slack |
| CPMK-2 (teknologi AI) | `AIExplanationService`: Gemini API menjelaskan hasil optimasi |
| CPL 5 (teknik modern) | Node.js, Sequelize ORM, EJS, dan integrasi AI |

## Pemecahan Masalah

| Masalah | Penyebab dan solusi |
| --- | --- |
| `Cannot find module ...` | Dependency belum terpasang. Jalankan `npm install` di folder yang berisi `package.json`. |
| `EADDRINUSE` (port terpakai) | Port 3000 dipakai aplikasi lain. Jalankan `set PORT=3001 && npm start` lalu buka `localhost:3001`. |
| Penjelasan berlabel "tanpa AI" | `GEMINI_API_KEY` belum diisi di `.env`, atau Gemini tidak dapat dihubungi. Alasannya tampil di bawah penjelasan. |
| AI menjawab model tidak ditemukan | Tambahkan `GEMINI_MODEL=nama_model` di `.env`. Daftar model ada di dokumentasi Gemini API. |
| Tampilan berantakan atau grafik kosong | Bootstrap dan Chart.js dimuat dari CDN, jadi komputer harus terhubung ke internet. |
| Ingin mengulang dari data kosong | Hentikan aplikasi, hapus file `data/production_lp.sqlite`, lalu jalankan lagi. Skenario contoh dibuat ulang otomatis. |

## Catatan

- Jika API key belum diisi atau AI tidak bisa dihubungi, aplikasi memakai penjelasan otomatis (tanpa AI) dan tidak error.
- Nama model AI bisa diganti lewat `GEMINI_MODEL` di file `.env`.
- Jangan upload file `.env` ke GitHub (sudah masuk `.gitignore`).
