# GTFS K12: enam pola perjalanan (pilot)

Sumber: GTFS PT Transportasi Jakarta, ZIP bertanggal 20 November 2026.
SHA-256 ZIP pengujian: 6f0c4f9161f3e930efe72d0cefc205dcbcb5fd74d9b8f013a3343d23131fc297.

## Arsitektur
GTFS trips.txt, shapes.txt, stops.txt dan stop_times.txt adalah sumber operasional Koridor 12. Berkas GeoJSON WebGIS lama bukan lagi sumber geometri/keanggotaan K12; atribut lama dipakai untuk ID logis dan metadata integrasi, bila cocok berdasarkan nama serta jarak paling jauh 90 m. Rute lainnya tidak dimigrasikan.

Proses ETL secara lokal dengan: python tools/build-gtfs-k12.py --zip file_gtfs.zip
Output: data/gtfs-k12-all-20261120.json.
Browser tidak mengunduh ZIP atau melakukan join seluruh feed GTFS. Snapshot kecil diproses oleh js/gtfs-k12-adapter.js dan dirender melalui Leaflet.

## Pola perjalanan
| Trip | Kunjungan dalam stop_times | Stop ID unik |
|---|---:|---:|
| 12-R04 | 22 | 22 |
| 12-R03 | 20 | 20 |
| 12-R01 | 18 | 17 |
| 12-R02 | 14 | 14 |
| 12-P03 | 15 | 15 |
| 12-L01 | 24 | 22 |

Keterbatasan: pada perjalanan yang mengunjungi stop ID sama lebih dari sekali (R01 dan L01), daftar halte/navigasi popup memakai kunjungan pertama karena model daftar saat ini berbasis titik fisik, bukan entri kunjungan. Stop_times asli tetap disimpan lengkap dalam snapshot.

## UI dan permalink
Di panel koridor 12 tersedia selector pola GTFS: default Semua pola (6), atau salah satu trip. Ketika trip dipilih, peta menggunakan shape dan halte yang dilayani trip tersebut. Popup, panel, dan status jaringan lain tetap mengikuti D5. Permalink: ?mode=BRT&route=BRT_12&gtfs_pattern=12-L01.

## QA dan rollback
QA: npm run test:gtfs-k12 dan npm run test:regression serta workflow browser pada PR. Informasi feed bukan jaminan kondisi operasional real-time.

Rollback: revert PR pilot enam pola bila muncul regresi, dan kembalikan snapshot dua-pola sebelumnya. Dokumentasi atribusi terpisah tersedia di THIRD_PARTY_NOTICES.md.
