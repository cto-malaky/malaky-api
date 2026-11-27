-- Run in Supabase SQL Editor after reviewing in staging.
-- Both RPCs are SECURITY INVOKER and executable only by service_role.
CREATE OR REPLACE FUNCTION public.unify_export_catalog()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = ''
AS $$
 SELECT jsonb_build_object(
   'ok', true,
   'version', '1.0',
   'generated_at', now(),
   'currency', 'ILS',
   'count', (SELECT count(*) FROM public.products),
   'products', coalesce((
     SELECT jsonb_agg(
       jsonb_build_object(
         'id', p.id,
         'name', p.name,
         'description', p.description,
         'base_price', p.price,
         'image_url', p.image_url,
         'is_active', coalesce(p.is_active,false),
         'availability_status', p.availability_status,
         'categories', coalesce((
           SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug,'is_active',coalesce(c.is_active,false)) ORDER BY c.sort_order,c.id)
           FROM public.product_categories pc JOIN public.categories c ON c.id = pc.category_id
           WHERE pc.product_id = p.id
         ), '[]'::jsonb),
         'options', coalesce((
           SELECT jsonb_agg(jsonb_build_object(
             'id',po.id,'code',po.code,'name',po.name,'is_required',coalesce(po.is_required,false),
             'values',coalesce((
               SELECT jsonb_agg(jsonb_build_object('id',v.id,'value',v.value,'label',v.label,'price_modifier',v.price_modifier) ORDER BY v.id)
               FROM public.product_option_values v WHERE v.option_id=po.id
             ),'[]'::jsonb)
           ) ORDER BY po.id)
           FROM public.product_options po WHERE po.product_id=p.id
         ), '[]'::jsonb),
         'addon_sets', coalesce((
           SELECT jsonb_agg(jsonb_build_object(
             'id',s.id,'code',s.code,'title',s.title,'description',s.description,
             'items',coalesce((
               SELECT jsonb_agg(jsonb_build_object(
                 'addon_id',a.addon_id,'name',a.addon_name,'unit_price',a.unit_price,
                 'min_qty',a.min_qty,'max_qty',a.max_qty,'sort_order',a.sort_order
               ) ORDER BY a.sort_order,a.addon_id)
               FROM public.get_product_addons(p.id) a WHERE a.addon_set_id=s.id
             ),'[]'::jsonb)
           ) ORDER BY s.sort_order,s.id)
           FROM public.addon_sets s
           WHERE s.is_active=true
             AND EXISTS (SELECT 1 FROM public.get_product_addons(p.id) a WHERE a.addon_set_id=s.id)
         ),'[]'::jsonb)
       ) ORDER BY p.id)
     FROM public.products p
   ), '[]'::jsonb)
 );
$$;

REVOKE ALL ON FUNCTION public.unify_export_catalog() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unify_export_catalog() TO service_role;

CREATE OR REPLACE FUNCTION public.unify_find_customers(p_search text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  term text := left(btrim(coalesce(p_search,'')),100);
  lim integer := least(greatest(coalesce(p_limit,20),1),50);
  offs integer := least(greatest(coalesce(p_offset,0),0),1000);
  result jsonb;
BEGIN
  IF length(term) < 2 THEN
    RAISE EXCEPTION 'search must contain at least 2 characters';
  END IF;
  WITH matching AS MATERIALIZED (
    SELECT p.id,p.full_name,p.phone,p.created_at
    FROM public.profiles p
    WHERE p.is_guest = false AND (
      p.full_name ILIKE '%' || term || '%'
      OR p.phone ILIKE '%' || term || '%'
      OR p.id::text = term
    )
  ), paged AS (
    SELECT * FROM matching ORDER BY created_at DESC,id LIMIT lim OFFSET offs
  ), customers AS (
    SELECT p.id,p.full_name,p.phone,p.created_at,
      public.cashback_effective_launch_at(p.id) AS launch_at,
      coalesce(w.balance,0) AS balance,
      coalesce(w.reserved,0) AS reserved,
      coalesce(w.recovery_due,0) AS recovery_due
    FROM paged p LEFT JOIN public.cashback_wallets w ON w.user_id=p.id
  )
  SELECT jsonb_build_object(
    'ok',true,'search',term,'limit',lim,'offset',offs,
    'total',(SELECT count(*) FROM matching),
    'customers',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id',c.id,'full_name',c.full_name,'phone',c.phone,
        'membership',jsonb_build_object(
          'tier',CASE WHEN n.eligible_orders >= s.gold_orders_threshold THEN 'gold' ELSE 'silver' END,
          'eligible_orders',n.eligible_orders,
          'gold_orders_threshold',s.gold_orders_threshold,
          'cashback_rate',CASE WHEN n.eligible_orders >= s.gold_orders_threshold THEN s.gold_rate ELSE s.silver_rate END,
          'cashback_enabled',c.launch_at IS NOT NULL
        ),
        'wallet',jsonb_build_object(
          'posted_balance',c.balance,
          'reserved',c.reserved,
          'recovery_due',c.recovery_due,
          'available_balance',greatest(c.balance-c.reserved-c.recovery_due,0),
          'minimum_spend_balance',s.minimum_spend_balance,
          'can_redeem',c.launch_at IS NOT NULL AND (c.balance-c.reserved-c.recovery_due)>=s.minimum_spend_balance
        )
      ) ORDER BY c.created_at DESC,c.id)
      FROM customers c
      CROSS JOIN public.cashback_settings s
      CROSS JOIN LATERAL (
        SELECT count(*) AS eligible_orders
        FROM public.orders o
        WHERE o.user_id=c.id AND c.launch_at IS NOT NULL AND o.created_at>=c.launch_at
          AND o.status IN ('confirmed','preparing','ready_to_pickup','on_the_way','delivered')
      ) n
      WHERE s.id=1
    ),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.unify_find_customers(text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unify_find_customers(text,integer,integer) TO service_role;
