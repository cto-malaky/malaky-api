import { authorized, jsonResponse, supabaseAdmin } from '@/lib/unify/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request: Request) {
  if (!authorized(request,'UNIFY_CATALOG_API_KEY')) return jsonResponse({ok:false,error:'unauthorized'},401);
  try {
    const {data,error}=await supabaseAdmin().rpc('unify_export_catalog');
    if (error) { console.error('Unify catalog RPC failed',error.code); return jsonResponse({ok:false,error:'upstream_error'},502); }
    return jsonResponse(data);
  } catch (e) { console.error('Unify catalog unavailable',e instanceof Error?e.message:'unknown'); return jsonResponse({ok:false,error:'server_error'},500); }
}
