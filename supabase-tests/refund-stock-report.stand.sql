-- Stand check for fix-refund-stock-report.sql. LOCAL stand only (synthetic rows, ends with ROLLBACK):
--   psql postgresql://postgres:postgres@127.0.0.1:55722/postgres -At -f supabase-tests/refund-stock-report.stand.sql
-- Expected: o1 partly_returned (2 missed), o2 returned / false, plain stock 2→5, kept variant 5→7.
BEGIN;
INSERT INTO public.products (id, name, image, price, stock, category_name, variants)
VALUES ('11111111-0000-4000-8000-0000000000a1', 'STAND refund test', 'x.jpg', 1000, 0, (SELECT name FROM categories LIMIT 1),
  '[{"variant_id":"33333333-0000-4000-8000-0000000000c1","color":"Oq","size":"1","stock":5,"sku":"T-1"}]');
INSERT INTO public.products (id, name, image, price, stock, category_name, variants)
VALUES ('11111111-0000-4000-8000-0000000000a2', 'STAND plain', 'x.jpg', 1000, 2, (SELECT name FROM categories LIMIT 1), '[]');
INSERT INTO public.orders (id, order_number, status, user_id, user_name, user_phone, delivery_info, items, subtotal, delivery_fee, total, fulfilled_at, payment_method)
VALUES ('22222222-0000-4000-8000-0000000000b1', 'STAND-REFUND-1', 'approved', 'stand', 'STAND', '+998000000000', '{"type":"self_pickup"}', '[
 {"productId":"11111111-0000-4000-8000-0000000000a1","variantId":"33333333-0000-4000-8000-0000000000c9","quantity":2,"price":1000,"productName":"STAND refund test"},
 {"productId":"11111111-0000-4000-8000-0000000000a1","variantId":"33333333-0000-4000-8000-0000000000c1","quantity":1,"price":1000},
 {"productId":"11111111-0000-4000-8000-0000000000a2","quantity":3,"price":1000},
 {"id":"11111111-0000-4000-8000-0000000000a1","quantity":1,"price":1000,"selectedColor":"Qora","selectedSize":"9"}
]', 4000, 0, 4000, now(), 'payme');
INSERT INTO public.orders (id, order_number, status, user_id, user_name, user_phone, delivery_info, items, subtotal, delivery_fee, total, fulfilled_at, payment_method)
VALUES ('22222222-0000-4000-8000-0000000000b2', 'STAND-REFUND-2', 'approved', 'stand', 'STAND', '+998000000000', '{"type":"self_pickup"}', '[
 {"productId":"11111111-0000-4000-8000-0000000000a1","variantId":"33333333-0000-4000-8000-0000000000c1","quantity":1,"price":1000}]', 1000, 0, 1000, now(), 'payme');
UPDATE orders SET items = replace(items::text, '33333333-0000-4000-8000-0000000000c1', (SELECT variants->0->>'variant_id' FROM products WHERE id='11111111-0000-4000-8000-0000000000a1'))::jsonb WHERE order_number LIKE 'STAND-REFUND-%';
SELECT 'r1', payment_internal.refund_order('22222222-0000-4000-8000-0000000000b1', 'payme:test', true) ->> 'stock';
SELECT 'o1', refund->>'stock', refund->'reconcile', jsonb_array_length(refund->'stock_missed'), refund->>'needs_reconciliation' FROM orders WHERE order_number='STAND-REFUND-1';
SELECT 'missed', refund->'stock_missed' FROM orders WHERE order_number='STAND-REFUND-1';
SELECT 'r2', payment_internal.refund_order('22222222-0000-4000-8000-0000000000b2', 'payme:test', true) ->> 'stock';
SELECT 'o2', refund->>'stock', refund->>'needs_reconciliation' FROM orders WHERE order_number='STAND-REFUND-2';
SELECT 'p', name, stock, variants->0->>'stock' FROM products WHERE id::text LIKE '11111111-0000-4000-8000-0000000000a%' ORDER BY name;
ROLLBACK;
