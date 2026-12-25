-- ===================================================================
-- Migrasi Keamanan & Optimasi Indeks Skalabilitas
-- Jalankan di: Dashboard Supabase -> SQL Editor -> New query -> Run
-- ===================================================================

-- 1. Tabel privat khusus rahasia admin (TIDAK dapat diakses oleh anon/authenticated)
CREATE TABLE IF NOT EXISTS public.admin_secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.admin_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_secrets FROM anon, authenticated;
GRANT ALL ON public.admin_secrets TO service_role;

DROP POLICY IF EXISTS "Service role only admin_secrets" ON public.admin_secrets;
CREATE POLICY "Service role only admin_secrets"
  ON public.admin_secrets
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 2. Pindahkan github_token lama dari cache_data (jika ada) ke admin_secrets lalu hapus dari cache_data
INSERT INTO public.admin_secrets (key, value, updated_at)
SELECT key, value, COALESCE(updated_at, NOW())
FROM public.cache_data
WHERE key = 'github_token' AND value IS NOT NULL
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = EXCLUDED.updated_at;

DELETE FROM public.cache_data WHERE key = 'github_token';

-- 3. Perketat RLS cache_data agar kunci sensitif tidak terbaca publik
DROP POLICY IF EXISTS "Public read cache_data" ON public.cache_data;
CREATE POLICY "Public read cache_data"
  ON public.cache_data
  FOR SELECT
  TO anon, authenticated
  USING (key IN ('perbandingan', 'rekap_data', 'bentuk_pendidikan_list'));

-- 4. Indeks komposit untuk filter gabungan provinsi + bentuk_pendidikan + ORDER BY npsn
CREATE INDEX IF NOT EXISTS idx_sekolah_prov_bentuk_npsn
  ON public.sekolah (nama_provinsi, bentuk_pendidikan, npsn);
