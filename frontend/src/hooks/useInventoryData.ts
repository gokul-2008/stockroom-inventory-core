import { useQuery } from '@tanstack/react-query';
import { useAppContext } from '../context/AppContext';
import { inventoryService } from '../services/inventoryService';

export function useCompanies() {
  return useQuery({
    queryKey: ['companies'],
    queryFn: () => inventoryService.getCompanies(),
  });
}

export function useLocations() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['locations', activeCompanyId],
    queryFn: () => inventoryService.getLocations(activeCompanyId),
  });
}

export function useEmployees() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['employees', activeCompanyId],
    queryFn: () => inventoryService.getEmployees(activeCompanyId),
  });
}

export function useProducts() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['products', activeCompanyId],
    queryFn: () => inventoryService.getProducts(activeCompanyId),
  });
}

export function useSerializedDevices() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['devices', activeCompanyId],
    queryFn: () => inventoryService.getSerializedDevices(activeCompanyId),
  });
}

export function useInventoryBalances(locationId?: string) {
  const { activeCompanyId, activeLocationId } = useAppContext();
  const effectiveLocationId = locationId || activeLocationId;
  return useQuery({
    queryKey: ['balances', activeCompanyId, effectiveLocationId],
    queryFn: () => inventoryService.getInventoryBalances(activeCompanyId, effectiveLocationId),
  });
}

export function useLedgerOnHand(locationId?: string) {
  const { activeCompanyId, activeLocationId } = useAppContext();
  const effectiveLocationId = locationId || activeLocationId;
  return useQuery({
    queryKey: ['ledgerOnHand', activeCompanyId, effectiveLocationId],
    queryFn: () => inventoryService.getInventoryBalances(activeCompanyId, effectiveLocationId),
  });
}

export function useStockMovements() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['movements', activeCompanyId],
    queryFn: () => inventoryService.getStockMovements(activeCompanyId),
  });
}

export function usePurchaseOrders() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['purchaseOrders', activeCompanyId],
    queryFn: () => inventoryService.getPurchaseOrders(activeCompanyId),
  });
}

export function useReceivingRecords() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['receiving', activeCompanyId],
    queryFn: () => inventoryService.getReceivingRecords(activeCompanyId),
  });
}

export function useTransfers() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['transfers', activeCompanyId],
    queryFn: () => inventoryService.getTransfers(activeCompanyId),
  });
}

export function useStockCounts() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['stockCounts', activeCompanyId],
    queryFn: () => inventoryService.getStockCounts(activeCompanyId),
  });
}

export function useImportJobs() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['importJobs', activeCompanyId],
    queryFn: () => inventoryService.getImportJobs(activeCompanyId),
  });
}

export function useServiceRecords() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['serviceRecords', activeCompanyId],
    queryFn: () => inventoryService.getServiceRecords(activeCompanyId),
  });
}

export function useActivities() {
  const { activeCompanyId } = useAppContext();
  return useQuery({
    queryKey: ['activities', activeCompanyId],
    queryFn: () => inventoryService.getActivities(activeCompanyId),
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => inventoryService.getNotifications(),
  });
}
