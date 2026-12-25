/**
 * Penyimpanan aman GitHub Token:
 * Prioritas 1: Environment variable (GITHUB_TOKEN / GH_TOKEN)
 * Prioritas 2: Tabel privat `admin_secrets` (hanya dapat diakses service_role, bukan cache_data publik)
 */

export async function getGitHubToken(env, supabase) {
  const envToken = env?.GITHUB_TOKEN || env?.GH_TOKEN;
  if (envToken) {
    return { token: String(envToken).trim(), source: 'env' };
  }

  if (!supabase) return { token: '', source: 'none' };

  try {
    const { data: row } = await supabase
      .from('admin_secrets')
      .select('value')
      .eq('key', 'github_token')
      .maybeSingle();

    if (row?.value) {
      return { token: String(row.value).trim(), source: 'database' };
    }
  } catch (e) {
    // Abaikan jika tabel belum dimigrasi
  }

  return { token: '', source: 'none' };
}

export async function saveGitHubToken(supabase, token) {
  const { error } = await supabase.from('admin_secrets').upsert({
    key: 'github_token',
    value: token,
    updated_at: new Date().toISOString(),
  });

  if (error) {
    throw new Error(error.message);
  }

  // Bersihkan sisa token lama di cache_data jika ada
  try {
    await supabase.from('cache_data').delete().eq('key', 'github_token');
  } catch {}
}
