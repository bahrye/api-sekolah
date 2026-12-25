import { getSupabase } from '../lib/db.js';
import { getSessionFromRequest } from '../lib/auth.js';
import { getGitHubToken, saveGitHubToken } from '../lib/github-token-store.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let supabase = null;
  try {
    supabase = getSupabase(env);
  } catch (e) {}

  const { token, source } = await getGitHubToken(env, supabase);
  return new Response(JSON.stringify({ ok: true, configured: Boolean(token), source }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const token = (body.token || '').trim();

    if (!token) {
      return new Response(JSON.stringify({ ok: false, error: 'Token GitHub tidak boleh kosong.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabase = getSupabase(env);
    await saveGitHubToken(supabase, token);

    return new Response(
      JSON.stringify({ ok: true, message: 'Token GitHub berhasil disimpan secara aman.' }),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Gagal menyimpan token: ' + err.message }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}
