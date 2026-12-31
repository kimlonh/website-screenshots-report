import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const WIDTHS = { desktop: 842, tablet: 595, mobile: 340 };
const MARGIN = 24;
const HEADER = 46;

// The built-in PDF fonts cover Latin-1, so other letters lose their accents and other scripts become "?".
const latin = (s) => [...String(s).normalize('NFC')].map((c) => (/[\x20-\x7e\xa1-\xac\xae-\xff]/.test(c) ? c
    : c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
        .replace(/[^\x20-\x7e]/g, '?'))).join('');
function fit(text, font, size, max) {
    let s = latin(text);
    if (font.widthOfTextAtSize(s, size) <= max) return s;
    while (s && font.widthOfTextAtSize(`${s}...`, size) > max) s = s.slice(0, -1);
    return `${s}...`;
}

/** A cover with the title, followed by the list of captured pages. */
function addCover(pdf, { font, bold }, shots, title) {
    const [width, height, margin, line] = [842, 595, 56, 30];
    const grey = rgb(0.35, 0.35, 0.35);
    const pages = new Map();
    for (const { url, title: name, device } of shots) {
        if (!pages.has(url)) pages.set(url, { name: name || url, devices: [] });
        pages.get(url).devices.push(device);
    }
    const inner = width - margin * 2;
    let page = pdf.addPage([width, height]);
    page.drawText(fit(title, bold, 28, inner), { x: margin, y: height - 100, size: 28, font: bold });
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    page.drawText(`${count(pages.size, 'page')}, ${count(shots.length, 'screenshot')} | ${shots[0].capturedAt.slice(0, 10)}`, { x: margin, y: height - 128, size: 12, font, color: grey });
    let y = height - 175;
    for (const [url, { name, devices }] of pages) {
        if (y < margin) { page = pdf.addPage([width, height]); y = height - margin - 12; }
        page.drawText(fit(name, bold, 11, inner), { x: margin, y, size: 11, font: bold });
        page.drawText(fit(`${url} | ${devices.join(', ')}`, font, 9, inner), { x: margin, y: y - 12, size: 9, font, color: grey });
        y -= line;
    }
}

/** One PDF page per screenshot, sized to the image so that nothing is cropped or squeezed. */
export async function buildReport(shots, format, title = '') {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const heading = String(title).trim();
    pdf.setTitle(heading || 'Website screenshot report');
    if (heading) addCover(pdf, { font, bold }, shots, heading);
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
