import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const WIDTHS = { desktop: 842, tablet: 595, mobile: 340 };
const MARGIN = 24;
const HEADER = 46;

// The built-in PDF fonts only cover Latin-1.
const latin = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '?');
function fit(text, font, size, max) {
    let s = latin(text);
    if (font.widthOfTextAtSize(s, size) <= max) return s;
    while (s && font.widthOfTextAtSize(`${s}...`, size) > max) s = s.slice(0, -1);
    return `${s}...`;
}

/** One PDF page per screenshot, sized to the image so that nothing is cropped or squeezed. */
export async function buildReport(shots, format) {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    pdf.setTitle('Website screenshot report');
    for (const shot of shots) {
        const image = format === 'png' ? await pdf.embedPng(shot.buffer) : await pdf.embedJpg(shot.buffer);
        const width = WIDTHS[shot.device];
        const inner = width - MARGIN * 2;
        const imageHeight = inner * (image.height / image.width);
        const height = imageHeight + HEADER + MARGIN * 2;
        const page = pdf.addPage([width, height]);
        page.drawText(fit(shot.url, bold, 11, inner), { x: MARGIN, y: height - MARGIN - 11, size: 11, font: bold });
        page.drawText(fit(`${shot.device} | ${shot.capturedAt.slice(0, 16).replace('T', ' ')} UTC`, font, 9, inner),
            { x: MARGIN, y: height - MARGIN - 27, size: 9, font, color: rgb(0.35, 0.35, 0.35) });
        page.drawImage(image, { x: MARGIN, y: MARGIN, width: inner, height: imageHeight });
    }
    return Buffer.from(await pdf.save());
}
