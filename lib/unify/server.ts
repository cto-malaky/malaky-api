import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { createHash, timingSafeEqual } from 'node:crypto';

export const runtime = 'nodejs';

export function authorized(request: Request, envName: 'UNIFY_CATALOG_API_KEY'|'UNIFY_CUSTOMERS_API_KEY'): boolean {
  const configured = process.env[envName];
  const supplied = request.headers.get('x-api-key');
  if (!configured || !supplied || configured.length < 32) return false;
  const a = createHash('sha256').update(supplied).digest();
  const b = createHash('sha256').update(configured).digest();
  return timingSafeEqual(a,b);
}

export function supabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase server credentials are not configured');
  return createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false}});
}

export function jsonResponse(body: unknown, status=200) {
  return Response.json(body,{status,headers:{'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff'}});
}
