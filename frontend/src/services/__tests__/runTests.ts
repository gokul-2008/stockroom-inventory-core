import { runApiClientTests } from './apiClient.test';

async function main() {
  console.log('Running StockRoom API Compatibility Audit Test Suite...\n');
  try {
    const res = await runApiClientTests();
    console.log(res.message);
    console.log('\nALL INTEGRATION AUDIT TESTS PASSED SUCCESSFULLY.');
    process.exit(0);
  } catch (err) {
    console.error('TEST FAILURE:', err);
    process.exit(1);
  }
}

main();
