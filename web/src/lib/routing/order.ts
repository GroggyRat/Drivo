// Visiting order for one vehicle's round trip, on any cost matrix.

export function tourCost(cost: number[][], order: number[]) {
  let total = 0, prev = 0;
  for (const i of order) { total += cost[prev][i]; prev = i; }
  return total + cost[prev][0];
}

/** Visiting order (indices 1..n) for a round trip from 0, on an asymmetric cost matrix. */
export function bestOrder(cost: number[][]): number[] {
  const n = cost.length - 1;
  if (n <= 0) return [];
  const tour = (order: number[]) => tourCost(cost, order);
  // Nearest neighbour from the depot.
  const left = new Set(Array.from({ length: n }, (_, i) => i + 1));
  let order: number[] = [];
  let at = 0;
  while (left.size) {
    let best = -1;
    for (const i of left) if (best < 0 || cost[at][i] < cost[at][best]) best = i;
    order.push(best); left.delete(best); at = best;
  }
  // Improve with 2-opt (reverse a run) and or-opt (move one stop), until neither helps.
  let current = tour(order);
  for (let improved = true; improved;) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const c = tour(candidate);
        if (c + 1e-6 < current) { order = candidate; current = c; improved = true; }
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const candidate = [...order];
        const [s] = candidate.splice(i, 1);
        candidate.splice(j, 0, s);
        const c = tour(candidate);
        if (c + 1e-6 < current) { order = candidate; current = c; improved = true; }
      }
    }
  }
  return order;
}

