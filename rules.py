# rules.py — aturan posisi tangan crochet.py
# ------------------------------------------------------------
# Ubah angka di bawah ini, lalu tekan RUN di halaman workshop.
#
# Setiap tangan berisi 21 titik landmark MediaPipe.
# Tiap titik = [x, y, z]; x dan y bernilai 0..1 (posisi di gambar).
#   0 = pergelangan     4 = ujung jempol     8 = ujung telunjuk
#   5, 6, 7 = ruas telunjuk                  9 = pangkal jari tengah
# ------------------------------------------------------------
import math

# === PARAMETER ===
# 1.0 = sesuai contoh coach. Lebih besar = lebih longgar, lebih kecil = lebih ketat.
TOLERANSI = 1.0
# === END PARAMETER ===

# --- Angka dasar hasil kalibrasi coach (1 Des 2026, 45 foto) ---
# Pegang hakpen benar: rasio 0.06-0.20, salah: 0.49-0.61, jadi batasnya 0.35.
JARAK_MAKS = 0.35
# Sudut telunjuk dan tangan benang belum bisa membedakan benar/salah, jadi dimatikan.
SUDUT_MIN = 0
JEPIT_BENANG_MAKS = 9
SUDUT_BENANG_MIN = 0


def jarak(a, b):
    """Jarak 2D antara dua titik."""
    return math.dist(a[:2], b[:2])


def ukuran_telapak(tangan):
    """Pergelangan (0) ke pangkal jari tengah (9), biar jarak nggak tergantung jauh-dekat kamera."""
    return jarak(tangan[0], tangan[9]) or 1e-6


def tekukan(a, b, c):
    """Seberapa menekuk sendi di titik b (0 = lurus)."""
    v1 = (a[0] - b[0], a[1] - b[1])
    v2 = (c[0] - b[0], c[1] - b[1])
    n = math.hypot(*v1) * math.hypot(*v2) or 1e-6
    cos = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / n))
    return 180 - math.degrees(math.acos(cos))


def check_pose(level, tangan_list):
    """
    level       : 0 = HALO TANGAN, 1 = PEGANG HAKPEN, 2+ = level rajut
    tangan_list : daftar tangan, tangan utama paling depan
    Kembalikan  : (ok, pesan, titik_yang_dicek)
    """
    if level == 0:
        if len(tangan_list) >= 2:
            return True, "Dua tangan terdeteksi!", [0]
        return False, f"Angkat kedua tangan ke kamera ({len(tangan_list)}/2)", [0]

    if not tangan_list:
        return False, "Tangan belum terlihat di kamera", []

    # Level 2 ke atas (slip knot, chain, single crochet): jari terus bergerak
    # saat merajut, jadi jarak jempol-telunjuk berubah-ubah walau caranya benar.
    # Kamera cukup memastikan kedua tangan terlihat; benar-tidaknya simpul dicek coach.
    if level >= 2:
        if len(tangan_list) < 2:
            return False, "Pastikan kedua tangan terlihat di kamera", [0]
        return True, "Posisi sesuai panduan! Tunjukkan hasilnya ke coach", [4, 8]

    t = tangan_list[0]
    rasio = jarak(t[4], t[8]) / ukuran_telapak(t)
    tekuk = tekukan(t[5], t[6], t[8])

    if rasio > JARAK_MAKS * TOLERANSI:
        return False, "Dekatkan jempol ke telunjuk, jepit hakpennya", [4, 8]
    if tekuk < SUDUT_MIN / TOLERANSI:
        return False, "Tekuk sedikit telunjukmu", [5, 6, 8]

    # Tangan benang hanya dinilai kalau kelihatan di kamera.
    if len(tangan_list) >= 2:
        b = tangan_list[1]
        jepit = jarak(b[4], b[12]) / ukuran_telapak(b)
        tekuk_b = tekukan(b[5], b[6], b[8])
        if jepit > JEPIT_BENANG_MAKS * TOLERANSI:
            return False, "Tangan benang: jepit benang dengan jempol dan jari tengah", [4, 8]
        if tekuk_b < SUDUT_BENANG_MIN / TOLERANSI:
            return False, "Tangan benang: tekuk telunjuk untuk mengait benang", [4, 8]
    return True, "Posisi sesuai panduan!", [4, 8]
