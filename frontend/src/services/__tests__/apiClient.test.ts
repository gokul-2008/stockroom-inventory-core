import { apiClient, IS_MOCK_ADAPTER_ACTIVE } from '../apiClient';
import { inventoryService } from '../inventoryService';

export async function runApiClientTests(): Promise<{ passed: boolean; message: string }> {
  const results: string[] = [];

  if (typeof IS_MOCK_ADAPTER_ACTIVE !== 'boolean') {
    throw new Error('IS_MOCK_ADAPTER_ACTIVE should be a boolean.');
  }
  results.push('✓ IS_MOCK_ADAPTER_ACTIVE configuration toggle verified');

  if (!apiClient || typeof apiClient.get !== 'function') {
    throw new Error('apiClient instance invalid.');
  }
  results.push('✓ apiClient AxiosInstance verified');

  const locations = await inventoryService.getLocations('comp-zenmark');
  if (!Array.isArray(locations)) {
    throw new Error('getLocations should return an array.');
  }
  results.push(`✓ getLocations returned ${locations.length} location records`);

  const products = await inventoryService.getProducts('comp-zenmark');
  if (!Array.isArray(products)) {
    throw new Error('getProducts should return an array.');
  }
  results.push(`✓ getProducts returned ${products.length} product records`);

  const transfers = await inventoryService.getTransfers('comp-zenmark');
  if (!Array.isArray(transfers)) {
    throw new Error('getTransfers should return an array.');
  }
  results.push(`✓ getTransfers returned ${transfers.length} transfer records`);

  return {
    passed: true,
    message: `All API client integration tests passed:\n${results.join('\n')}`,
  };
}
