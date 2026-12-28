import { api } from './api';
import type { Product, ProductVariant, SerializedDevice } from '../types/inventory';

export interface StockBatch {
  id: string;
  variantId: string;
  batchNumber: string;
  expiryDate?: string;
  initialQty: number;
  availableQty: number;
}

export interface CreateProductPayload {
  name: string;
  uom: string;
  perishable?: boolean;
  countryOfOrigin?: string;
  variants: Array<{
    sku: string;
    barcode: string;
    size?: string;
    colour?: string;
  }>;
}

export const productsService = {
  async getProducts(): Promise<Product[]> {
    const res = await api.get<{ products: Product[] } | Product[]>('/items/products');
    return Array.isArray(res.data) ? res.data : res.data.products || [];
  },

  async getProductById(id: string): Promise<Product> {
    const res = await api.get<Product>(`/items/products/${id}`);
    return res.data;
  },

  async createProduct(payload: CreateProductPayload): Promise<Product> {
    const res = await api.post<Product>('/items/products', payload);
    return res.data;
  },

  async updateProduct(id: string, payload: Partial<CreateProductPayload>): Promise<Product> {
    const res = await api.patch<Product>(`/items/products/${id}`, payload);
    return res.data;
  },

  async addVariant(productId: string, variant: { sku: string; barcode: string; size?: string; colour?: string }): Promise<ProductVariant> {
    const res = await api.post<ProductVariant>(`/items/products/${productId}/variants`, variant);
    return res.data;
  },

  async getVariantByBarcode(barcode: string): Promise<ProductVariant> {
    const res = await api.get<ProductVariant>(`/items/variants/by-barcode/${barcode}`);
    return res.data;
  },

  async registerSerials(variantId: string, serialNumbers: string[]): Promise<SerializedDevice[]> {
    const res = await api.post<SerializedDevice[]>(`/items/variants/${variantId}/serials`, { serialNumbers });
    return res.data;
  },

  async createBatch(batch: { variantId: string; batchNumber: string; expiryDate?: string; initialQty: number }): Promise<StockBatch> {
    const res = await api.post<StockBatch>('/items/batches', batch);
    return res.data;
  },

  async getBatches(variantId?: string): Promise<StockBatch[]> {
    const url = variantId ? `/items/batches?variantId=${variantId}` : '/items/batches';
    const res = await api.get<{ batches: StockBatch[] } | StockBatch[]>(url);
    return Array.isArray(res.data) ? res.data : res.data.batches || [];
  },
};
