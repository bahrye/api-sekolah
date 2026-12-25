import { createClient } from '@supabase/supabase-js';
import { MISSING_DATABASE_URL_MSG } from '../../lib/db.js';
import { createSessionToken, createAuthCookie } from '../../lib/auth.js';

// Rate limiter per-IP di memori isolate (pertahanan lapis pertama selain Cloudflare WAF)
const LOGIN_ATTEMPTS = new Map();
const MAX_FAILED_ATTEMPTS = 10;
const WINDOW_MS = 5 * 60 * 1000;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(ip);
  if (!entry || now > entry.resetAt) {
    return { blocked: false };
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    return { blocked: true, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { blocked: false };
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(ip);
  if (!entry || now > entry.resetAt) {
    LOGIN_ATTEMPTS.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
  // Jaga ukuran Map agar tidak tumbuh tanpa batas
  if (LOGIN_ATTEMPTS.size > 1000) {
    for (const [k, v] of LOGIN_ATTEMPTS.entries()) {
      if (now > v.resetAt) LOGIN_ATTEMPTS.delete(k);
    }
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';

  const rate = checkLoginRateLimit(clientIp);
  if (rate.blocked) {
    return new Response(
      JSON.stringify({ ok: false, error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${rate.retryAfterSec} detik.` }),
      {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': String(rate.retryAfterSec) },
      }
    );
  }

  try {
    let email = '';
    let password = '';

    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      email = (body.email || '').trim();
      password = body.password || '';
    } else {
      const formData = await request.formData().catch(() => new FormData());
      email = (formData.get('email') || '').toString().trim();
      password = (formData.get('password') || '').toString();
    }

    if (!email || !password) {
      return new Response(JSON.stringify({ ok: false, error: 'Email dan password wajib diisi.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const sbUrl = env?.SUPABASE_URL || process?.env?.SUPABASE_URL;
    const sbKey = env?.SUPABASE_ANON_KEY || env?.SUPABASE_SERVICE_ROLE_KEY || process?.env?.SUPABASE_ANON_KEY || process?.env?.SUPABASE_SERVICE_ROLE_KEY;
    if (!sbUrl || !sbKey) {
      throw new Error(MISSING_DATABASE_URL_MSG);
    }

    // Gunakan client terpisah (non-cached) khusus login agar tidak mencemari sesi singleton service_role
    const authClient = createClient(sbUrl, sbKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    let isAuthenticated = false;

    // Verifikasi melalui Supabase Auth (Tersimpan aman di skema internal auth.users)
    try {
      const { data: authData, error: authErr } = await authClient.auth.signInWithPassword({
        email,
        password,
      });
      if (!authErr && authData?.user) {
        isAuthenticated = true;
      }
    } catch (e) {
      console.warn('Supabase Auth check error:', e.message);
    }

    if (!isAuthenticated) {
      recordFailedAttempt(clientIp);
      return new Response(
        JSON.stringify({ ok: false, error: 'Email atau password yang Anda masukkan salah.' }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    LOGIN_ATTEMPTS.delete(clientIp);

    // Login sukses: Buat token sesi
    const token = await createSessionToken(email, env);
    const isHttps = new URL(request.url).protocol === 'https:';
    const cookie = createAuthCookie(token, isHttps);

    return new Response(
      JSON.stringify({
        ok: true,
        email,
        message: 'Login berhasil.',
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie': cookie,
        },
      }
    );
  } catch (err) {
    console.error('Login error:', err);
    return new Response(
      JSON.stringify({ ok: false, error: 'Terjadi kesalahan sistem saat memproses login.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}
