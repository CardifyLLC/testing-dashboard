import { degrees, rgb } from 'pdf-lib';
import { layoutCornerLabels } from '../src/services/pdfExportLabels.mjs';
const pt = mm => mm * 72 / 25.4;
const mm = value => value * 25.4 / 72;

export function labelOrderPdfPages(pdf, font, customerName, obstaclesByPage) {
  const pages = pdf.getPages();
  if (pages.length !== obstaclesByPage.length) throw new Error('PDF page labels do not match the exported pages.');
  pages.forEach((page, index) => {
    const labels = layoutCornerLabels({
      width: mm(page.getWidth()), height: mm(page.getHeight()), customerName,
      pageNumber: index + 1, totalPages: pages.length, obstacles: obstaclesByPage[index],
      measureText: (text, size) => mm(font.widthOfTextAtSize(text, size)),
    });
    for (const label of labels) page.drawText(label.text, {
      x: pt(label.x), y: page.getHeight() - pt(label.y), size: label.fontSize,
      font, color: rgb(0, 0, 0), rotate: degrees(label.angle),
    });
  });
}
