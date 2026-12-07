// Roberto C Kakui
// Count variance: difference between what was counted and what the system expected.
// Zero variance needs no approval; any other value stays PENDING until a manager decides.
export function computeVariance(expectedQty: number, countedQty: number): number {
  return countedQty - expectedQty;
}

export function initialVarianceStatus(variance: number): 'APPROVED' | 'PENDING' {
  return variance === 0 ? 'APPROVED' : 'PENDING';
}
