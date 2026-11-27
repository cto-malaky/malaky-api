import { authorized, jsonResponse, supabaseAdmin } from '@/lib/unify/server';
import { limitCustomerSearch } from '@/lib/unify/rate-limit';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request: Request) {
  if (!authorized(request,'UNIFY_CUSTOMERS_API_KEY')) return jsonResponse({ok:false,error:'unauthorized'},401);
  const params=new URL(request.url).searchParams;
  const search=(params.get('search')??'').trim();
  if (search.length<2 || search.length>100) return jsonResponse({ok:false,error:'search_must_be_2_to_100_characters'},400);
  const rawLimit=params.get('limit')??'20';
  const rawOffset=params.get('offset')??'0';
  if (!/^\d+$/.test(rawLimit) || !/^\d+$/.test(rawOffset)) return jsonResponse({ok:false,error:'invalid_pagination'},400);
  const limit=Math.min(Math.max(Number(rawLimit),1),50);
  const offset=Math.min(Number(rawOffset),1000);
  try {
    const limitResult = await limitCustomerSearch(request.headers.get('x-api-key')!);
    if (!limitResult.allowed) return Response.json({ok:false,error:'rate_limited'}, {status:429,headers:{'Retry-After':String(limitResult.retryAfter),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    const {data,error}=await supabaseAdmin().rpc('unify_find_customers',{p_search:search,p_limit:limit,p_offset:offset});
    if (error) { console.error('Unify customers RPC failed',error.code); return jsonResponse({ok:false,error:'upstream_error'},502); }
    return jsonResponse(data);
  } catch (e) { console.error('Unify customers unavailable',e instanceof Error?e.message:'unknown'); return jsonResponse({ok:false,error:'service_unavailable'},503); }
}
