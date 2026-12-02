// Coordinates are millimetres from the top-left; text uses point sizes.
const PT_PER_MM = 72 / 25.4;
const clean = value => String(value || '').normalize('NFKC').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
export const printableCustomerName = value => clean(value || 'Unknown Customer')
  .replace(/[\u2010-\u2015]/gu, '-')
  .replace(/[^\x20-\x7e\xa0-\xff\u20ac\u2018-\u201a\u201c-\u201e\u2026]/gu, '?');

const intersects = (a, b) => a.x < b.x + b.width + .5 && a.x + a.width > b.x - .5
  && a.y < b.y + b.height + .5 && a.y + a.height > b.y - .5;

function fitName(name, suffix, maxWidth, measure) {
  if (measure(name + suffix) <= maxWidth) return name + suffix;
  const chars = Array.from(name);
  while (chars.length && measure(chars.join('') + '...' + suffix) > maxWidth) chars.pop();
  return chars.length ? chars.join('') + '...' + suffix : suffix.trim();
}

// Prefer horizontal labels. When a calibrated grid reaches the top/bottom
// edge, use the side margin at that corner without moving or covering cards.
export function layoutCornerLabels({ width, height, customerName, pageNumber, totalPages, obstacles = [], measureText }) {
  const name = printableCustomerName(customerName);
  const suffix = ` - ${pageNumber} of ${totalPages}`;
  const placed = [];
  for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
    const right = corner.endsWith('right'), bottom = corner.startsWith('bottom');
    let result;
    for (const fontSize of [12, 10, 9, 8]) {
      const h = fontSize / PT_PER_MM * 1.2;
      for (const angle of [0, 90]) {
        const maxWidth = angle ? Math.min(50, height / 2 - 8) : width / 2 - 8;
        const text = fitName(name, suffix, maxWidth, text => measureText(text, fontSize));
        const w = measureText(text, fontSize);
        const box = angle
          ? { x: right ? width - 3 - h : 3, y: bottom ? height - 3 - w : 3, width: h, height: w }
          : { x: right ? width - 3 - w : 3, y: bottom ? height - 3 - h : 3, width: w, height: h };
        if (box.x < 0 || box.y < 0 || box.x + box.width > width || box.y + box.height > height) continue;
        if ([...obstacles.filter(Boolean), ...placed.map(item => item.box)].some(item => intersects(box, item))) continue;
        // Baseline has room for both ascenders and descenders in the box.
        result = { text, fontSize, angle, corner, box,
          x: angle ? box.x + h * .8 : box.x,
          y: angle ? box.y + w : box.y + h * .8 };
        break;
      }
      if (result) break;
    }
    if (!result) throw new Error(`No safe space for the ${corner} PDF label. Leave a clear corner margin in the export layout.`);
    placed.push(result);
  }
  return placed;
}

export function pageCustomerName(page) {
  const names = [...new Set((page?.entries || []).map(entry => clean(entry.card?.customerName || entry.customerName)).filter(Boolean))];
  return names.join(' / ') || clean(page?.customerName) || 'Unknown Customer';
}

// Apply after all pages exist, so optional backs and partial sheets count once.
export function labelJsPdfPages(doc, pages) {
  if (pages.length !== doc.getNumberOfPages()) throw new Error('PDF page labels do not match the exported pages.');
  for (let index = 0; index < pages.length; index++) {
    doc.setPage(index + 1);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(0, 0, 0);
    const labels = layoutCornerLabels({
      width: doc.internal.pageSize.getWidth(), height: doc.internal.pageSize.getHeight(),
      ...pages[index], pageNumber: index + 1, totalPages: pages.length,
      measureText: (text, size) => { doc.setFontSize(size); return doc.getTextWidth(text); },
    });
    for (const label of labels) {
      doc.setFontSize(label.fontSize);
      doc.text(label.text, label.x, label.y, { angle: label.angle });
    }
  }
}
