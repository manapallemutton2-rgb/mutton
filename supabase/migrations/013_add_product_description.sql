-- Add a customer-facing description column to products.
-- Run this in the Supabase SQL editor.

alter table public.products
  add column if not exists description text;
