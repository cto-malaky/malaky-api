import { createClient } from "@supabase/supabase-js";
import { mobileIdentity } from "./phone";

const admin = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/**
 * Auth users (not public.profiles) are the authority for phone/password accounts.
 * Supabase Admin listUsers does not support a phone filter; paginate all pages.
 * Never treat a failed lookup as "not found": propagate the error, fail closed.
 */
export async function findRegisteredUserByPhone(phone: string) {
  const target = mobileIdentity(phone);
  if (!target) return null;

  const perPage = 500;
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users ?? [];
    const match = users.find(user =>
      !user.is_anonymous &&
      !user.deleted_at &&
      mobileIdentity(user.phone) === target
    );
    if (match) return match;
    if (users.length < perPage) return null;
  }
}
