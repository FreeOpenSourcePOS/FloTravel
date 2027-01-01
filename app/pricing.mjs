const sum = values => values.reduce((total, value) => total + value, 0);
const isPaise = value => Number.isSafeInteger(value) && value >= 0;

export function itemCost(item) {
  return item.options?.find(option => option.id === item.chosen)?.cost ?? null;
}

export function quoteTotals(items) {
  const rows = items.map(item => ({ id: item.id, cost: itemCost(item), price: item.price ?? null }));
  const missingCost = rows.filter(row => row.cost === null).map(row => row.id);
  const missingPrice = rows.filter(row => row.price === null).map(row => row.id);
  const losing = rows.filter(row => row.cost !== null && row.price !== null && row.price < row.cost).map(row => row.id);
  const cost = sum(rows.map(row => row.cost ?? 0));
  const price = sum(rows.map(row => row.price ?? 0));
  const profit = missingCost.length || missingPrice.length ? null : price - cost;
  return { cost, price, profit, missingCost, missingPrice, losing };
}

export function shareProblem(items) {
  if (!items.length) return { code: 'empty', message: 'Add at least one item before sharing' };
  const totals = quoteTotals(items);
  if (totals.missingCost.length) return { code: 'missing-cost', message: 'Add the purchase price for every item' };
  if (totals.missingPrice.length) return { code: 'missing-price', message: 'Add the customer price for every item' };
  if (totals.price < totals.cost) {
    return { code: 'below-cost', message: 'The total customer price is below the total purchase price' };
  }
  return null;
}

export function commissionAmount(cost, { type, value }) {
  if (!isPaise(cost)) throw new Error('Purchase price must be a whole number of paise');
  if (!isPaise(value)) throw new Error('Commission must be zero or more');
  if (type === 'amount') return value;
  if (type !== 'percent') throw new Error('Commission type must be amount or percent');
  return safeNumber((BigInt(cost) * BigInt(value) + 9999n) / 10000n);
}

export function autoAdjust(items, commission, rounding = 10000) {
  checkAdjustable(items, rounding);
  const costs = items.map(itemCost);
  const totalCost = costs.reduce((total, cost) => total + BigInt(cost), 0n);
  const target = totalCost + BigInt(commissionAmount(safeNumber(totalCost), commission));
  const locked = items.reduce((total, item) => total + (item.locked ? BigInt(item.price) : 0n), 0n);
  const unlockedCosts = costs.filter((cost, index) => !items[index].locked).map(BigInt);
  const prices = spread(unlockedCosts, target - locked, BigInt(rounding));
  safeNumber(prices.reduce((total, price) => total + price, locked));
  let next = 0;
  return items.map(item => ({ ...item, price: item.locked ? item.price : safeNumber(prices[next++]) }));
}

function checkAdjustable(items, rounding) {
  if (!items.length) throw new Error('Add at least one item first');
  if (!Number.isSafeInteger(rounding) || rounding <= 0) throw new Error('Rounding must be a positive number of paise');
  if (items.some(item => !isPaise(itemCost(item)))) throw new Error('Add the purchase price for every item first');
  if (items.every(item => item.locked)) throw new Error('Unlock at least one customer price first');
  if (items.some(item => item.locked && !isPaise(item.price))) throw new Error('Every locked item needs a customer price');
}

// Largest remainder in units of `rounding`, with each item held at or above its cost.
function spread(costs, wanted, rounding) {
  const unitsFor = amount => (amount + rounding - 1n) / rounding;
  const totalCost = costs.reduce((total, cost) => total + cost, 0n);
  const minimums = costs.map(unitsFor);
  const least = minimums.reduce((total, units) => total + units, 0n);
  const needed = unitsFor(wanted > totalCost ? wanted : totalCost);
  const units = needed > least ? needed : least;
  const weights = totalCost ? costs : costs.map(() => 1n);
  const weight = totalCost || BigInt(costs.length);
  const shares = weights.map((value, index) => {
    const floor = units * value / weight;
    return floor > minimums[index] ? floor : minimums[index];
  });
  const shortfall = index => units * weights[index] - shares[index] * weight;
  let left = shares.reduce((total, share) => total - share, units);
  while (left > 0n) {
    let best = 0;
    shares.forEach((share, index) => { if (shortfall(index) > shortfall(best)) best = index; });
    shares[best] += 1n;
    left -= 1n;
  }
  while (left < 0n) {
    let best = -1;
    shares.forEach((share, index) => {
      if (share > minimums[index] && (best < 0 || shortfall(index) <= shortfall(best))) best = index;
    });
    shares[best] -= 1n;
    left += 1n;
  }
  return shares.map(share => share * rounding);
}

function safeNumber(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('This amount is too large');
  return Number(value);
}
