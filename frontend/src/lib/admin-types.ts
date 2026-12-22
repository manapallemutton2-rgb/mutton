/** Shared admin entity types (extracted from the admin page). */

export type Product = {
  id: string;
  name: string;
  unit: string;
  price: number;
  active: boolean;
  category: string;
  subcategory?: string | null;
  image_url?: string | null;
  images?: string | null;
  stock?: number | null;
  priority?: number | null;
  description?: string | null;
};
export type Category = {
  id: string;
  name: string;
  slug: string;
  priority?: number | null;
  image_url?: string | null;
  created_at?: string;
};
export type Subcategory = {
  id: string;
  category_slug: string;
  name: string;
  slug: string;
  priority?: number | null;
};

export type Community = { id: string; name: string };
export type Block = { id: string; community_id: string; name: string };
export type Order = {
  id: string;
  order_number: string;
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  packing_note: string | null;
  community_name: string;
  block_name: string;
  total: number;
  status: string;
  payment_status: string;
  payment_method?: string | null;
  email: string | null;
  fulfillment_status: string;
  created_at: string;
  delivery_slot?: string | null;
};
export type OrderItem = {
  id: string;
  order_id: string;
  product_id?: string | null;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

export const ORDERS_PER_PAGE = 50;

