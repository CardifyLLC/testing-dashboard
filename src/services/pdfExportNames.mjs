import { getPacificDate } from './orderDates.mjs';

const safe = (value, fallback) => {
  let name = Array.from(String(value || '').normalize('NFKC').trim()
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-'))
    .slice(0, 80).join('').replace(/^[. -]+|[. -]+$/g, '');
  if (!name) name = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = 'Customer-' + name;
  return name;
};

export function purchaseDate(value) {
  if (!value) return 'date-unknown';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  try { return getPacificDate(value); } catch { return 'date-unknown'; }
}

export function orderPdfBaseName(order = {}) {
  if (!order.customer_name && !order.customerName && !order.created_at && !order.order_created_at && !order.orderDate && !order.paid_at) {
    return 'order-' + safe(order.order_id || order.id, 'unknown');
  }
  return safe(order.customer_name || order.customerName, 'Customer') + '_'
    + purchaseDate(order.paid_at || order.order_created_at || order.created_at || order.orderDate);
}

export function orderPdfFileName(order, storagePath, index = 0, count = 1) {
  const stock = String(storagePath || '').split('/').pop().match(/^(standard|foil)(-part-\d+-of-\d+)?\.pdf$/i);
  const suffix = stock ? `_${stock[1]}${stock[2] || ''}` : count > 1 ? `-part-${index + 1}-of-${count}` : '';
  return orderPdfBaseName(order) + suffix + '.pdf';
}

export function batcherExportBaseName(pages) {
  const cards = pages.flatMap(page => (page.entries || []).map(entry => entry.card || {})).filter(card => !card.isPromo);
  const names = [...new Set(cards.map(card => card.customerName?.trim()).filter(Boolean))];
  const dates = [...new Set(cards.map(card => purchaseDate(card.orderDate || card.created_at)))].sort();
  const name = names.length === 1 ? names[0] : names.length ? 'Multiple-customers' : 'Customer';
  const date = dates.length === 1 ? dates[0] : dates.length ? `${dates[0]}_to_${dates.at(-1)}` : 'date-unknown';
  return safe(name, 'Customer') + '_' + date;
}
