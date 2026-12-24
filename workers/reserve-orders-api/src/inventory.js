/** 本日受取の注文だけ、単品とお弁当の内訳を合算して在庫を確保する。 */
export function planInventory(items, availability, pickupDate, now = new Date()) {
  var today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
  if (pickupDate !== today) return { remaining: {} };
  var quantities = {};
  items.forEach(function (item) {
    var parts = item.bentoComposition || [{ productId: item.productId, quantity: 1 }];
    parts.forEach(function (part) {
      quantities[part.productId] = (quantities[part.productId] || 0) + item.quantity * part.quantity;
    });
  });
  var remaining = {};
  var shortages = [];
  Object.keys(quantities).forEach(function (id) {
    var row = availability.items && availability.items[id];
    if (!row || row.stockDate !== today || row.remainingStock == null) return;
    if (!Number.isSafeInteger(row.remainingStock) || row.remainingStock < quantities[id]) {
      shortages.push(id);
    } else {
      remaining[id] = row.remainingStock - quantities[id];
    }
  });
  return shortages.length ? { error: 'insufficient_stock', productIds: shortages } : { remaining: remaining };
}
