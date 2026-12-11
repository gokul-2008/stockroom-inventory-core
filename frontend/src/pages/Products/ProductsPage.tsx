import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Barcode, Edit3, Package, Plus, Search, Smartphone } from 'lucide-react';
import {
  useInventoryBalances,
  useLocations,
  useProducts,
  useSerializedDevices,
  useServiceRecords,
  useStockMovements,
} from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import { PRODUCT_IMAGES } from '../../data/sampleData';
import type {
  DeviceCondition,
  Product,
  ProductCategory,
  SerializedDevice,
} from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { SafeImage } from '../../components/common/MediaAssets';
import { ProductThumbnail } from '../../components/common/ProductThumbnail';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { ErrorState, PageHeader } from '../../components/common/StateViews';
import { formatCurrencyInr, formatDateTime, formatNumber } from '../../utils/formatters';

const createProductSchema = z.object({
  name: z.string().min(3, 'Product name must be at least 3 characters.').max(120, 'Product name cannot exceed 120 characters.'),
  brand: z.string().min(2, 'Brand is required.').max(64, 'Brand cannot exceed 64 characters.'),
  category: z.enum(['Smartphones', 'Laptops', 'Televisions', 'Accessories']),
  description: z.string().min(8, 'Provide a concise technical description.').max(500, 'Description cannot exceed 500 characters.'),
  trackingRequirement: z.enum(['SERIALIZED_IMEI', 'SERIALIZED_SN', 'BATCH_QUANTITY']),
  sku: z.string().min(4, 'SKU is required.').max(64, 'SKU cannot exceed 64 characters.').regex(/^[A-Za-z0-9-]+$/, 'Use alphanumeric and hyphens only.'),
  barcode: z.string().max(64, 'Barcode cannot exceed 64 characters.').optional(),
  color: z.string().min(2, 'Color is required.').max(32, 'Color cannot exceed 32 characters.'),
  storage: z.string().max(32, 'Storage cannot exceed 32 characters.').optional(),
  modelCode: z.string().min(2, 'Model code is required.').max(64, 'Model code cannot exceed 64 characters.'),
  configuration: z.string().min(2, 'Configuration details required.').max(120, 'Configuration cannot exceed 120 characters.'),
  reorderLevel: z.number().min(1, 'Minimum reorder level is 1.').max(1000000),
  unitCostInr: z.number().min(100, 'Unit cost must be at least ₹100.').max(100000000),
});

type CreateProductFormValues = z.infer<typeof createProductSchema>;

const addVariantSchema = z.object({
  sku: z.string().min(4, 'SKU is required.').max(64, 'SKU cannot exceed 64 characters.').regex(/^[A-Za-z0-9-]+$/, 'Use alphanumeric and hyphens only.'),
  barcode: z.string().max(64, 'Barcode cannot exceed 64 characters.').optional(),
  color: z.string().min(2, 'Color is required.').max(32, 'Color cannot exceed 32 characters.'),
  storage: z.string().max(32, 'Storage cannot exceed 32 characters.').optional(),
  modelCode: z.string().min(2, 'Model code is required.').max(64, 'Model code cannot exceed 64 characters.'),
  configuration: z.string().min(2, 'Configuration required.').max(120, 'Configuration cannot exceed 120 characters.'),
  reorderLevel: z.number().min(1).max(1000000),
  unitCostInr: z.number().min(100).max(100000000),
});

type AddVariantFormValues = z.infer<typeof addVariantSchema>;

export const ProductsPage: React.FC = () => {
  const { activeCompanyId, pushToast } = useAppContext();
  const queryClient = useQueryClient();

  const { data: products = [], isLoading: loadingProducts, isError, refetch } = useProducts();
  const { data: devices = [], isLoading: loadingDevices } = useSerializedDevices();
  const { data: balances = [] } = useInventoryBalances();
  const { data: locations = [] } = useLocations();
  const { data: movements = [] } = useStockMovements();
  const { data: serviceRecords = [] } = useServiceRecords();

  const [activeTab, setActiveTab] = useState<'CATALOG' | 'DEVICES'>('CATALOG');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [deviceStatusFilter, setDeviceStatusFilter] = useState<string>('ALL');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [variantTarget, setVariantTarget] = useState<Product | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<SerializedDevice | null>(null);
  const [registerDeviceOpen, setRegisterDeviceOpen] = useState(false);

  const [newDeviceForm, setNewDeviceForm] = useState({
    identifier: '',
    variantId: '',
    locationId: 'loc-cwh-01',
    condition: 'NEW' as DeviceCondition,
    notes: '',
  });
  const [formApiError, setFormApiError] = useState<string | null>(null);

  const productForm = useForm<CreateProductFormValues>({
    resolver: zodResolver(createProductSchema),
    defaultValues: {
      category: 'Smartphones',
      trackingRequirement: 'SERIALIZED_IMEI',
      reorderLevel: 10,
      unitCostInr: 45000,
    },
  });

  const variantForm = useForm<AddVariantFormValues>({
    resolver: zodResolver(addVariantSchema),
    defaultValues: {
      reorderLevel: 10,
      unitCostInr: 50000,
    },
  });

  const brands = useMemo(
    () => Array.from(new Set(products.map((p) => p.brand))).sort(),
    [products],
  );

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (brandFilter !== 'ALL' && p.brand !== brandFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.variants.some(
          (v) =>
            v.sku.toLowerCase().includes(q) ||
            (v.barcode && v.barcode.toLowerCase().includes(q)),
        )
      );
    });
  }, [products, searchTerm, categoryFilter, brandFilter]);

  const filteredDevices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return devices.filter((d) => {
      if (deviceStatusFilter !== 'ALL' && d.status !== deviceStatusFilter) return false;
      if (!q) return true;
      const prod = products.find((p) => p.id === d.productId);
      return (
        d.identifier.toLowerCase().includes(q) ||
        d.sku.toLowerCase().includes(q) ||
        (prod?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [devices, products, searchTerm, deviceStatusFilter]);

  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name.replace(' (Sample)', '') || id;

  const productTotalStock = (productId: string) =>
    balances
      .filter((b) => b.productId === productId)
      .reduce((sum, b) => sum + b.totalQty, 0);

  const handleCreateProduct = async (values: CreateProductFormValues) => {
    setFormApiError(null);
    try {
      await inventoryService.createProduct({
        companyId: activeCompanyId,
        name: values.name,
        brand: values.brand,
        category: values.category,
        description: values.description,
        trackingRequirement: values.trackingRequirement,
        imageUrl: PRODUCT_IMAGES[values.category],
        initialVariant: {
          sku: values.sku,
          barcode: values.barcode || undefined,
          color: values.color,
          storage: values.storage || undefined,
          modelCode: values.modelCode,
          configuration: values.configuration,
          reorderLevel: values.reorderLevel,
          unitCostInr: values.unitCostInr,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      await queryClient.invalidateQueries({ queryKey: ['activities'] });
      pushToast({
        tone: 'success',
        title: 'Product registered',
        description: `${values.name} (${values.sku.toUpperCase()}) added to catalog.`,
      });
      productForm.reset();
      setCreateOpen(false);
    } catch (err) {
      setFormApiError(err instanceof Error ? err.message : 'Unable to register product.');
    }
  };

  const handleAddVariant = async (values: AddVariantFormValues) => {
    if (!variantTarget) return;
    setFormApiError(null);
    try {
      const updated = await inventoryService.addVariant(variantTarget.id, {
        sku: values.sku,
        barcode: values.barcode || undefined,
        color: values.color,
        storage: values.storage || undefined,
        modelCode: values.modelCode,
        configuration: values.configuration,
        reorderLevel: values.reorderLevel,
        unitCostInr: values.unitCostInr,
      });
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      setSelectedProduct(updated);
      setVariantTarget(null);
      variantForm.reset();
      pushToast({
        tone: 'success',
        title: 'Variant added',
        description: `SKU ${values.sku.toUpperCase()} attached to ${updated.name}.`,
      });
    } catch (err) {
      setFormApiError(err instanceof Error ? err.message : 'Unable to add variant.');
    }
  };

  const handleEditProductSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      const updated = await inventoryService.updateProduct(editingProduct.id, {
        name: editingProduct.name,
        brand: editingProduct.brand,
        category: editingProduct.category,
        description: editingProduct.description,
        isActive: editingProduct.isActive,
      });
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      setEditingProduct(null);
      setSelectedProduct(updated);
      pushToast({
        tone: 'success',
        title: 'Product updated',
        description: `${updated.name} metadata saved.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update product.',
      });
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormApiError(null);
    const allVariants = products.flatMap((p) =>
      p.variants.map((v) => ({ product: p, variant: v })),
    );
    const chosen = allVariants.find((item) => item.variant.id === newDeviceForm.variantId);
    if (!chosen) {
      setFormApiError('Select a product variant SKU.');
      return;
    }
    try {
      await inventoryService.registerSerializedDevice({
        companyId: activeCompanyId,
        identifier: newDeviceForm.identifier,
        identifierType:
          chosen.product.trackingRequirement === 'SERIALIZED_IMEI'
            ? 'IMEI'
            : 'SERIAL_NUMBER',
        productId: chosen.product.id,
        variantId: chosen.variant.id,
        sku: chosen.variant.sku,
        locationId: newDeviceForm.locationId,
        condition: newDeviceForm.condition,
        notes: newDeviceForm.notes || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
      pushToast({
        tone: 'success',
        title: 'Serialized unit registered',
        description: `${newDeviceForm.identifier.toUpperCase()} recorded in Device Registry.`,
      });
      setNewDeviceForm({
        identifier: '',
        variantId: '',
        locationId: 'loc-cwh-01',
        condition: 'NEW',
        notes: '',
      });
      setRegisterDeviceOpen(false);
    } catch (err) {
      setFormApiError(err instanceof Error ? err.message : 'Duplicate or invalid device identifier.');
    }
  };

  const productColumns: ColumnDef<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      sortValue: (p) => p.name,
      render: (p) => (
        <div className="flex items-center gap-3">
          <ProductThumbnail src={p.imageUrl} alt={p.name} category={p.category} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-[#20232C]">{p.name}</p>
            <p className="text-xs text-[#5B635E]">
              {p.brand} · {p.category}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'sku',
      header: 'Primary SKU',
      sortValue: (p) => p.variants[0]?.sku ?? '',
      render: (p) => (
        <div>
          <span className="font-mono text-xs text-[#20232C]">{p.variants[0]?.sku}</span>
          {p.variants.length > 1 && (
            <span className="ml-1.5 font-mono text-xs font-medium text-[#7A590D]">
              +{p.variants.length - 1} var
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'tracking',
      header: 'Tracking Mode',
      sortValue: (p) => p.trackingRequirement,
      render: (p) => (
        <span className="font-mono text-xs text-[#5B635E]">
          {p.trackingRequirement.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'stock',
      header: 'Total Units',
      align: 'right',
      sortValue: (p) => productTotalStock(p.id),
      render: (p) => (
        <span className="font-mono font-semibold tabular-nums text-[#176B52]">
          {formatNumber(productTotalStock(p.id))}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Registry Status',
      render: (p) => <StatusTag label={p.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => (
        <div
          className="flex items-center justify-end gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setEditingProduct({ ...p })}
            className="inline-flex items-center gap-1 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-2.5 py-1 text-xs font-medium text-[#20232C] hover:bg-[#ECEAE2]"
          >
            <Edit3 className="h-3 w-3" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormApiError(null);
              setVariantTarget(p);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[#176B52]/35 bg-[#176B52]/8 px-2.5 py-1 text-xs font-medium text-[#176B52] hover:bg-[#176B52]/15"
          >
            <Plus className="h-3 w-3" />
            <span>Variant</span>
          </button>
        </div>
      ),
    },
  ];

  const deviceColumns: ColumnDef<SerializedDevice>[] = [
    {
      key: 'identifier',
      header: 'IMEI / Serial Number',
      sortValue: (d) => d.identifier,
      render: (d) => (
        <div>
          <span className="font-mono font-semibold text-[#20232C]">{d.identifier}</span>
          <span className="ml-2 text-xs text-[#5B635E]">{d.identifierType}</span>
        </div>
      ),
    },
    {
      key: 'product',
      header: 'Product & SKU',
      sortValue: (d) => d.sku,
      render: (d) => {
        const prod = products.find((p) => p.id === d.productId);
        return (
          <div>
            <p className="font-medium text-[#20232C]">{prod?.name || d.productId}</p>
            <p className="font-mono text-xs text-[#5B635E]">{d.sku}</p>
          </div>
        );
      },
    },
    {
      key: 'location',
      header: 'Current Location',
      sortValue: (d) => d.locationId,
      render: (d) => <span className="text-[#20232C]">{locationName(d.locationId)}</span>,
    },
    {
      key: 'condition',
      header: 'Condition',
      sortValue: (d) => d.condition,
      render: (d) => <StatusTag label={d.condition} />,
    },
    {
      key: 'status',
      header: 'Device Status',
      sortValue: (d) => d.status,
      render: (d) => <StatusTag label={d.status} />,
    },
    {
      key: 'lastMovement',
      header: 'Last Movement',
      sortValue: (d) => d.lastMovementAt,
      render: (d) => (
        <span className="font-mono text-xs text-[#5B635E]">
          {formatDateTime(d.lastMovementAt)}
        </span>
      ),
    },
  ];

  if (isError) {
    return (
      <ErrorState
        message="Failed to retrieve product catalog from registry."
        onRetry={() => refetch()}
      />
    );
  }

  const serializedVariants = products.flatMap((p) =>
    p.trackingRequirement !== 'BATCH_QUANTITY'
      ? p.variants.map((v) => ({ product: p, variant: v }))
      : [],
  );

  const totalVariants = products.reduce((s, p) => s + p.variants.length, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Catalog & Serial Registry"
        title="Product Registry"
        icon={<Package className="h-5 w-5" aria-hidden="true" />}
        accentHex="#176B52"
        subtitle="Manage hardware catalog, variants, SKU/barcode identifiers, and individual serialized IMEI/SN units."
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setFormApiError(null);
                setRegisterDeviceOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D5A52E]/60 bg-[#D5A52E]/12 px-3.5 text-xs font-semibold text-[#6F5008] hover:bg-[#D5A52E]/22 whitespace-nowrap"
            >
              <Barcode className="h-3.5 w-3.5" />
              <span>Register IMEI / Serial</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFormApiError(null);
                setCreateOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#176B52] px-4 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Product</span>
            </button>
          </>
        }
      />

      {/* Catalog Summary Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Catalog Products</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#20232C]">
            {products.length}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Configured SKUs</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#176B52]">
            {totalVariants}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Tracked Serials / IMEIs</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#7A590D]">
            {devices.length}
          </p>
        </div>
        <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-3">
          <p className="text-xs text-[#5B635E]">Service Faulty Isolated</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#AD2F31]">
            {devices.filter((d) => d.status === 'SERVICE_FAULTY').length}
          </p>
        </div>
      </section>

      {/* Photorealistic Category Quick-Filter Strip */}
      <section aria-label="Hardware Category Gallery" className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {(['Smartphones', 'Laptops', 'Televisions', 'Accessories'] as ProductCategory[]).map((cat) => {
          const isSelected = categoryFilter === cat;
          const count = products.filter((p) => p.category === cat).length;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setActiveTab('CATALOG');
                setCategoryFilter(isSelected ? 'ALL' : cat);
              }}
              className={`group overflow-hidden rounded-md border text-left transition-all duration-200 ${
                isSelected
                  ? 'border-[#176B52] bg-[#FCFBF8] ring-2 ring-[#176B52]/20'
                  : 'border-[#DDDCD2] bg-[#FCFBF8] hover:border-[#176B52]/60'
              }`}
            >
              <div className="relative h-24 w-full overflow-hidden bg-[#20232C]">
                <SafeImage
                  src={PRODUCT_IMAGES[cat]}
                  alt={`${cat} hardware photography`}
                  fallbackLabel={cat}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#20232C]/75 via-[#20232C]/20 to-transparent" />
                <span className="absolute bottom-2 left-3 font-display text-xs font-bold text-[#FCFBF8]">
                  {cat}
                </span>
                <span
                  className={`absolute right-2.5 bottom-2 font-mono text-[11px] font-semibold ${
                    isSelected ? 'text-[#D5A52E]' : 'text-[#DCE4DF]'
                  }`}
                >
                  {count} {count === 1 ? 'line' : 'lines'}
                </span>
              </div>
            </button>
          );
        })}
      </section>

      {/* Segmented View Switcher & Filters */}
      <div className="flex flex-col gap-3 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1 self-start rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('CATALOG')}
            className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'CATALOG'
                ? 'bg-[#176B52] text-[#FCFBF8]'
                : 'text-[#5B635E] hover:text-[#20232C]'
            }`}
          >
            Product Catalog ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('DEVICES')}
            className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'DEVICES'
                ? 'bg-[#176B52] text-[#FCFBF8]'
                : 'text-[#5B635E] hover:text-[#20232C]'
            }`}
          >
            Serialized Devices ({devices.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#69716B]" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                activeTab === 'CATALOG'
                  ? 'Search product, brand, SKU, barcode...'
                  : 'Search IMEI, serial number, SKU...'
              }
              className="h-9 w-full sm:w-64 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] pr-3 pl-8 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#176B52] focus:bg-[#FCFBF8] focus:outline-none"
            />
          </div>

          {activeTab === 'CATALOG' ? (
            <>
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              >
                <option value="ALL">All Categories</option>
                <option value="Smartphones">Smartphones</option>
                <option value="Laptops">Laptops</option>
                <option value="Televisions">Televisions</option>
                <option value="Accessories">Accessories</option>
              </select>

              <select
                aria-label="Filter by brand"
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              >
                <option value="ALL">All Brands</option>
                {brands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <select
              aria-label="Filter by device status"
              value={deviceStatusFilter}
              onChange={(e) => setDeviceStatusFilter(e.target.value)}
              className="h-9 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
            >
              <option value="ALL">All Device Statuses</option>
              <option value="IN_STOCK">In Stock</option>
              <option value="RESERVED">Reserved / Display</option>
              <option value="IN_TRANSIT">In Transit</option>
              <option value="SERVICE_FAULTY">Service Faulty</option>
            </select>
          )}
        </div>
      </div>

      {activeTab === 'CATALOG' ? (
        <DataTable
          data={filteredProducts}
          columns={productColumns}
          keyExtractor={(p) => p.id}
          onRowClick={(p) => setSelectedProduct(p)}
          isLoading={loadingProducts}
          emptyTitle="No products match current filters"
          emptyDescription="Reset search filters or register a new electronics SKU."
        />
      ) : (
        <DataTable
          data={filteredDevices}
          columns={deviceColumns}
          keyExtractor={(d) => d.id}
          onRowClick={(d) => setSelectedDevice(d)}
          isLoading={loadingDevices}
          emptyTitle="No serialized units match search"
          emptyDescription="Search by full or partial IMEI / Serial Number or register a newly received unit."
        />
      )}

      {/* Create Product Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register New Product & Initial Variant"
        subtitle="Unique SKU enforcement is active across Zenmark Digital."
        size="lg"
      >
        <form onSubmit={productForm.handleSubmit(handleCreateProduct)} className="space-y-4 text-[#20232C]">
          {formApiError && (
            <div
              role="alert"
              className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-xs text-[#AD2F31]"
            >
              {formApiError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Product Name</label>
              <input
                {...productForm.register('name')}
                placeholder="e.g. Aether Tab Pro 12"
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:bg-[#FCFBF8] focus:outline-none"
              />
              {productForm.formState.errors.name && (
                <p className="mt-1 text-xs text-[#AD2F31]">{productForm.formState.errors.name.message}</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Brand</label>
              <input
                {...productForm.register('brand')}
                placeholder="e.g. Aether Mobile"
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:bg-[#FCFBF8] focus:outline-none"
              />
              {productForm.formState.errors.brand && (
                <p className="mt-1 text-xs text-[#AD2F31]">{productForm.formState.errors.brand.message}</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Category</label>
              <select
                {...productForm.register('category')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              >
                <option value="Smartphones">Smartphones</option>
                <option value="Laptops">Laptops</option>
                <option value="Televisions">Televisions</option>
                <option value="Accessories">Accessories</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Tracking Requirement</label>
              <select
                {...productForm.register('trackingRequirement')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              >
                <option value="SERIALIZED_IMEI">Serialized IMEI (Handsets)</option>
                <option value="SERIALIZED_SN">Serialized Serial Number</option>
                <option value="BATCH_QUANTITY">Batch Quantity (Accessories)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#20232C]">Description</label>
            <textarea
              {...productForm.register('description')}
              rows={2}
              placeholder="Hardware specifications and packaging scope..."
              className="w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-2.5 text-xs text-[#20232C] focus:border-[#176B52] focus:bg-[#FCFBF8] focus:outline-none"
            />
            {productForm.formState.errors.description && (
              <p className="mt-1 text-xs text-[#AD2F31]">{productForm.formState.errors.description.message}</p>
            )}
          </div>

          <div className="border-t border-[#DDDCD2] pt-4">
            <h3 className="mb-3 text-xs font-semibold text-[#20232C]">Initial Variant & SKU Details</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">SKU</label>
                <input
                  {...productForm.register('sku')}
                  placeholder="ZMD-PHN-TAB12-256"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs uppercase text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
                {productForm.formState.errors.sku && (
                  <p className="mt-1 text-xs text-[#AD2F31]">{productForm.formState.errors.sku.message}</p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Barcode (EAN/UPC)</label>
                <input
                  {...productForm.register('barcode')}
                  placeholder="Optional 13-digit EAN"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Colour</label>
                <input
                  {...productForm.register('color')}
                  placeholder="Matte Graphite"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Storage / Size</label>
                <input
                  {...productForm.register('storage')}
                  placeholder="256 GB"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Model Code</label>
                <input
                  {...productForm.register('modelCode')}
                  placeholder="TP12-5G"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Configuration</label>
                <input
                  {...productForm.register('configuration')}
                  placeholder="12 GB RAM / Wi-Fi + 5G"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Reorder Minimum</label>
                <input
                  type="number"
                  {...productForm.register('reorderLevel', { valueAsNumber: true })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs tabular-nums text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Unit Cost (INR)</label>
                <input
                  type="number"
                  {...productForm.register('unitCostInr', { valueAsNumber: true })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs tabular-nums text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 py-2 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642]"
            >
              Register Product
            </button>
          </div>
        </form>
      </Modal>

      {/* Product Detail Modal */}
      <Modal
        open={Boolean(selectedProduct)}
        onClose={() => setSelectedProduct(null)}
        title={selectedProduct?.name || ''}
        subtitle={
          selectedProduct
            ? `${selectedProduct.brand} · ${selectedProduct.category} · ${selectedProduct.trackingRequirement.replace(/_/g, ' ')}`
            : undefined
        }
        size="xl"
      >
        {selectedProduct && (
          <div className="space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <ProductThumbnail
                src={selectedProduct.imageUrl}
                alt={selectedProduct.name}
                category={selectedProduct.category}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs leading-relaxed text-[#20232C]">
                  {selectedProduct.description}
                </p>
                <p className="mt-2 font-mono text-xs text-[#5B635E]">
                  Created {formatDateTime(selectedProduct.createdAt)} · Updated{' '}
                  {formatDateTime(selectedProduct.updatedAt)}
                </p>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#20232C]">
                  Configured Variants ({selectedProduct.variants.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setFormApiError(null);
                    setVariantTarget(selectedProduct);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#176B52] hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Variant</span>
                </button>
              </div>
              <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold text-[#5B635E]">
                    <tr>
                      <th className="px-3 py-2.5">SKU</th>
                      <th className="px-3 py-2.5">Colour / Storage</th>
                      <th className="px-3 py-2.5">Configuration</th>
                      <th className="px-3 py-2.5">Barcode</th>
                      <th className="px-3 py-2.5 text-right">Unit Cost</th>
                      <th className="px-3 py-2.5 text-right">On Hand</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDDCD2]">
                    {selectedProduct.variants.map((v) => {
                      const onHand = balances
                        .filter((b) => b.variantId === v.id)
                        .reduce((s, b) => s + b.totalQty, 0);
                      return (
                        <tr key={v.id} className="hover:bg-[#F5F2EA]/60">
                          <td className="px-3 py-2.5 font-mono font-medium text-[#20232C]">{v.sku}</td>
                          <td className="px-3 py-2.5 text-[#20232C]">
                            {v.color} {v.storage ? `· ${v.storage}` : ''}
                          </td>
                          <td className="px-3 py-2.5 text-[#5B635E]">{v.configuration}</td>
                          <td className="px-3 py-2.5 font-mono text-xs text-[#5B635E]">
                            {v.barcode || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatCurrencyInr(v.unitCostInr)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#176B52]">
                            {formatNumber(onHand)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Product Modal */}
      <Modal
        open={Boolean(editingProduct)}
        onClose={() => setEditingProduct(null)}
        title="Edit Product Metadata"
        subtitle="Modify catalog classification. Stock balances remain transaction-controlled."
        size="md"
      >
        {editingProduct && (
          <form onSubmit={handleEditProductSave} className="space-y-4 text-[#20232C]">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Product Name</label>
              <input
                required
                value={editingProduct.name}
                onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Brand</label>
                <input
                  required
                  value={editingProduct.brand}
                  onChange={(e) => setEditingProduct({ ...editingProduct, brand: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#20232C]">Category</label>
                <select
                  value={editingProduct.category}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      category: e.target.value as ProductCategory,
                    })
                  }
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
                >
                  <option value="Smartphones">Smartphones</option>
                  <option value="Laptops">Laptops</option>
                  <option value="Televisions">Televisions</option>
                  <option value="Accessories">Accessories</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Description</label>
              <textarea
                rows={3}
                value={editingProduct.description}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-2.5 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#20232C]">
              <input
                type="checkbox"
                checked={editingProduct.isActive}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, isActive: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>Active in operational catalog</span>
            </label>
            <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="rounded-md border border-[#DDDCD2] px-4 py-2 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642]"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add Variant Modal */}
      <Modal
        open={Boolean(variantTarget)}
        onClose={() => setVariantTarget(null)}
        title={`Add Variant · ${variantTarget?.name || ''}`}
        subtitle="Assign a globally unique SKU and configuration."
        size="md"
      >
        <form onSubmit={variantForm.handleSubmit(handleAddVariant)} className="space-y-3 text-[#20232C]">
          {formApiError && (
            <div
              role="alert"
              className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-xs text-[#AD2F31]"
            >
              {formApiError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">SKU</label>
              <input
                {...variantForm.register('sku')}
                placeholder="ZMD-NEW-SKU-01"
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs uppercase text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Barcode</label>
              <input
                {...variantForm.register('barcode')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Colour</label>
              <input
                {...variantForm.register('color')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Storage / Size</label>
              <input
                {...variantForm.register('storage')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Model Code</label>
              <input
                {...variantForm.register('modelCode')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Configuration</label>
              <input
                {...variantForm.register('configuration')}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Reorder Level</label>
              <input
                type="number"
                {...variantForm.register('reorderLevel', { valueAsNumber: true })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs tabular-nums text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#20232C]">Unit Cost (INR)</label>
              <input
                type="number"
                {...variantForm.register('unitCostInr', { valueAsNumber: true })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs tabular-nums text-[#20232C] focus:border-[#176B52] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setVariantTarget(null)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8] hover:bg-[#125642]"
            >
              Save Variant
            </button>
          </div>
        </form>
      </Modal>

      {/* Register Serialized Device Modal */}
      <Modal
        open={registerDeviceOpen}
        onClose={() => setRegisterDeviceOpen(false)}
        title="Register Serialized Device (IMEI / Serial)"
        subtitle="Duplicate IMEI or Serial Number identifiers are blocked automatically."
        size="md"
      >
        <form onSubmit={handleRegisterDevice} className="space-y-4 text-[#20232C]">
          {formApiError && (
            <div
              role="alert"
              className="rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3 py-2 text-xs text-[#AD2F31]"
            >
              {formApiError}
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium">Product Variant</label>
            <select
              required
              value={newDeviceForm.variantId}
              onChange={(e) => setNewDeviceForm({ ...newDeviceForm, variantId: e.target.value })}
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
            >
              <option value="">Select serialized SKU...</option>
              {serializedVariants.map(({ product, variant }) => (
                <option key={variant.id} value={variant.id}>
                  {product.name} · {variant.sku}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">IMEI or Serial Number</label>
            <input
              required
              value={newDeviceForm.identifier}
              onChange={(e) => setNewDeviceForm({ ...newDeviceForm, identifier: e.target.value })}
              placeholder="e.g. 358914092811499 or SN-VW14-2612-0011"
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono text-xs uppercase"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Location</label>
              <select
                value={newDeviceForm.locationId}
                onChange={(e) => setNewDeviceForm({ ...newDeviceForm, locationId: e.target.value })}
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} · {l.name.replace(' (Sample)', '')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Condition</label>
              <select
                value={newDeviceForm.condition}
                onChange={(e) =>
                  setNewDeviceForm({ ...newDeviceForm, condition: e.target.value as DeviceCondition })
                }
                className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
              >
                <option value="NEW">New (Saleable)</option>
                <option value="OPEN_BOX">Open Box</option>
                <option value="DEMO">Demo Stock (Non-Saleable)</option>
                <option value="FAULTY">Faulty (Service Isolation)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Notes</label>
            <input
              value={newDeviceForm.notes}
              onChange={(e) => setNewDeviceForm({ ...newDeviceForm, notes: e.target.value })}
              placeholder="Optional unit inspection remarks..."
              className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2.5 border-t border-[#DDDCD2] pt-4">
            <button
              type="button"
              onClick={() => setRegisterDeviceOpen(false)}
              className="rounded-md border border-[#DDDCD2] px-4 py-2 text-xs font-medium text-[#20232C]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#176B52] px-4 py-2 text-xs font-semibold text-[#FCFBF8]"
            >
              Register Device
            </button>
          </div>
        </form>
      </Modal>

      {/* Serialized Device Detail Drawer/Modal */}
      <Modal
        open={Boolean(selectedDevice)}
        onClose={() => setSelectedDevice(null)}
        title={`Device Traceability · ${selectedDevice?.identifier || ''}`}
        subtitle={
          selectedDevice
            ? `${selectedDevice.identifierType} · ${selectedDevice.sku} · ${locationName(selectedDevice.locationId)}`
            : undefined
        }
        size="lg"
      >
        {selectedDevice && (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-[#5B635E]">Condition</p>
                <div className="mt-1">
                  <StatusTag label={selectedDevice.condition} />
                </div>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Status</p>
                <div className="mt-1">
                  <StatusTag label={selectedDevice.status} />
                </div>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">Received On</p>
                <p className="mt-1 font-mono text-[#20232C]">
                  {formatDateTime(selectedDevice.receivedAt)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5B635E]">PO Reference</p>
                <p className="mt-1 font-mono text-[#20232C]">
                  {selectedDevice.purchaseOrderRef || 'Manual Registry'}
                </p>
              </div>
            </div>

            {selectedDevice.notes && (
              <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-3 text-xs text-[#20232C]">
                <span className="font-semibold">Unit Notes:</span> {selectedDevice.notes}
              </div>
            )}

            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#20232C]">
                <Smartphone className="h-3.5 w-3.5 text-[#176B52]" />
                <span>Movement History</span>
              </h3>
              <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
                {movements
                  .filter(
                    (m) =>
                      m.serialIdentifiers?.includes(selectedDevice.identifier) ||
                      (m.sku === selectedDevice.sku && m.locationId === selectedDevice.locationId),
                  )
                  .slice(0, 5)
                  .map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div>
                        <p className="font-mono font-medium text-[#20232C]">
                          {m.movementRef} · {m.referenceId}
                        </p>
                        <p className="text-xs text-[#5B635E]">{m.notes}</p>
                      </div>
                      <span className="font-mono text-xs text-[#5B635E]">
                        {formatDateTime(m.timestamp)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-[#20232C]">Service History</h3>
              {serviceRecords.filter((s) => s.deviceId === selectedDevice.id).length === 0 ? (
                <p className="rounded-md border border-[#DDDCD2] p-3 text-[#5B635E]">
                  No warranty or service-centre tickets recorded for this unit.
                </p>
              ) : (
                <div className="divide-y divide-[#DDDCD2] rounded-md border border-[#DDDCD2]">
                  {serviceRecords
                    .filter((s) => s.deviceId === selectedDevice.id)
                    .map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <div>
                          <p className="font-mono font-semibold text-[#20232C]">
                            {s.ticketRef} · {s.serviceCentreName}
                          </p>
                          <p className="text-xs text-[#5B635E]">{s.reportedFault}</p>
                        </div>
                        <StatusTag label={s.status} />
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
