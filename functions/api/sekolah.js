import { formatDbRowResponse } from '../lib/sekolah-schema.js';
import { getSupabase } from '../lib/db.js';
import {
  listSekolahSupabase,
  searchSekolahSupabase,
  listSekolahFilteredSupabase,
  getStatusSinkronisasiSupabase,
} from '../lib/sekolah-supabase.js';
import { handleStaticFallback } from '../lib/sekolah-static-fallback.js';

const DEVELOPER = 'Syamsul Bahri';

export async function onRequest(context) {
  const { searchParams } = new URL(context.request.url);
  const keyword = searchParams.get('keyword');
  const provinsi = searchParams.get('provinsi');
  const bentuk = searchParams.get('bentuk');

  const DEFAULT_LIMIT = 20;
  const MAX_LIMIT = 20;
  const MAX_OFFSET = 2000;

  let limit = parseInt(searchParams.get('limit'), 10);
  if (!Number.isFinite(limit) || limit < 1) limit = DEFAULT_LIMIT;
  limit = Math.min(limit, MAX_LIMIT);

  let offset = parseInt(searchParams.get('offset'), 10);
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const headers = {
    'Content-Type': 'application/json;charset=UTF-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Cache-Control': 'public, max-age=1800, s-maxage=86400, stale-while-revalidate=86400',
  };

  if (context.request.method === 'OPTIONS') {
    return new Response(null, { headers });
  }

  if (offset > MAX_OFFSET) {
    return new Response(
      JSON.stringify({
        status: 'error',
        message: `Parameter offset maksimal adalah ${MAX_OFFSET}. Gunakan filter provinsi, bentuk, atau keyword untuk mempersempit pencarian.`,
      }),
      { status: 400, headers }
    );
  }

  const trimmedKeyword = keyword?.trim() || '';
  const isNpsnPrefix = /^\d+$/.test(trimmedKeyword) || /^[Pp]\d+$/.test(trimmedKeyword);
  if (trimmedKeyword && !isNpsnPrefix && trimmedKeyword.length < 3) {
    return new Response(
      JSON.stringify({
        status: 'error',
        message: 'Kata kunci pencarian nama sekolah minimal 3 karakter.',
      }),
      { status: 400, headers }
    );
  }

  try {
    const supabase = getSupabase(context.env);

    // Jalankan query status dan query data sekolah secara bersamaan (paralel) agar responsif dan cepat
    const sinkronPromise = getStatusSinkronisasiSupabase(supabase);
    let rowsPromise;

    if (provinsi || bentuk) {
      const filters = {
        keyword: keyword?.trim() || undefined,
        provinsi: provinsi?.trim() || undefined,
        bentuk: bentuk?.trim() || undefined,
      };
      rowsPromise = listSekolahFilteredSupabase(supabase, filters, limit, offset);
    } else {
      rowsPromise = keyword
        ? searchSekolahSupabase(supabase, keyword.trim(), limit, offset)
        : listSekolahSupabase(supabase, limit, offset);
    }

    const [sinkron, rows] = await Promise.all([sinkronPromise, rowsPromise]);

    const totalSekolah = sinkron.total_sekolah;
    const formattedResults = rows.map((row) => formatDbRowResponse(row));

    const metadata = {
      limit_ditampilkan: limit,
      offset_saat_ini: offset,
      waktu_update_data_terakhir: sinkron.waktu_selesai_terakhir,
      waktu_update_data_terakhir_iso: sinkron.waktu_selesai_terakhir_iso,
      developer: DEVELOPER,
    };

    if (provinsi || bentuk || keyword) {
      metadata.total_data_tersedia = null;
      metadata.catatan_total = 'Total hasil pencarian/filter tidak dihitung dinamis agar kuota baca database tetap hemat.';
      metadata.has_more = formattedResults.length === limit;
    } else {
      metadata.total_data_tersedia = totalSekolah;
      metadata.has_more =
        totalSekolah != null
          ? offset + formattedResults.length < totalSekolah
          : formattedResults.length === limit;
    }

    const responsePayload = {
      status: 'success',
      source: 'API Sekolah Mandiri',
      developer: DEVELOPER,
      metadata,
      data: formattedResults,
    };

    if (keyword && formattedResults.length === 0) {
      responsePayload.message = 'Hmm, NPSN tidak ditemukan! 🕵️‍♂️ Pastikan angka NPSN yang dimasukkan sudah benar, atau sekolah tersebut mungkin belum terdaftar di semesta kami.';
    }

    return new Response(JSON.stringify(responsePayload), { headers });
  } catch (error) {
    console.warn('[FAILOVER] Supabase tidak dapat diakses, beralih ke static fallback:', error.message);
    try {
      return await handleStaticFallback(
        context,
        { keyword, provinsi, bentuk, limit, offset },
        error.message
      );
    } catch (fallbackError) {
      return new Response(
        JSON.stringify({
          status: 'error',
          message: 'Gagal memproses database: ' + error.message,
          fallback_error: fallbackError.message,
        }),
        { headers, status: 500 }
      );
    }
  }
}
