const fs = require('fs');
const path = require('path');
const { getActiveTemplate } = require('../src/services/ddqTemplateService');

function buildCddqPdf() {
  const template = getActiveTemplate();
  
  // Page setup: A4 = 595 x 842 points
  // Margins: left=45, right=550, top=795, bottom=45
  const pages = [];
  let currentPage = [];
  let y = 780;

  function newPage() {
    if (currentPage.length > 0) {
      pages.push(currentPage);
    }
    currentPage = [];
    y = 790;
  }

  function esc(s) {
    if (!s) return '';
    return String(s)
      .replace(/[^\x20-\x7E]/g, c => ({
        '§': 'Sec.', '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '•': '*'
      }[c] || ''))
      .replace(/([\\()])/g, '\\$1');
  }

  function wrap(text, maxChars) {
    const words = String(text).split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length > maxChars) {
        if (cur) lines.push(cur);
        cur = w;
      } else {
        cur = (cur + ' ' + w).trim();
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function checkY(needed) {
    if (y - needed < 50) {
      newPage();
    }
  }

  // Header / Title block
  currentPage.push({ type: 'header' });
  y -= 45;

  let totalQ = 0;
  let secNum = 1;

  for (const s of template.sections) {
    checkY(45);
    // Section Title
    currentPage.push({
      type: 'section_header',
      y: y,
      title: `SECTION ${secNum}: ${s.title.toUpperCase()}`
    });
    y -= 22;

    let qNum = 1;
    for (const q of s.questions) {
      totalQ++;
      const qCode = `${secNum}.${qNum}`;
      const qText = q.text || '';
      const wrappedQ = wrap(`${qCode}  ${qText}`, 78);
      
      const isYesNo = q.type === 'yesno';
      const isTable = q.type === 'table';
      
      let itemHeight = (wrappedQ.length * 13) + (isYesNo ? 20 : isTable ? 36 : 24);
      checkY(itemHeight);

      currentPage.push({
        type: 'question',
        y: y,
        lines: wrappedQ,
        qType: q.type,
        qCode: qCode
      });

      y -= (wrappedQ.length * 13);

      if (isYesNo) {
        currentPage.push({
          type: 'checkboxes',
          y: y
        });
        y -= 18;
      } else if (isTable) {
        currentPage.push({
          type: 'table_box',
          y: y
        });
        y -= 32;
      } else {
        currentPage.push({
          type: 'text_line',
          y: y
        });
        y -= 20;
      }

      y -= 6; // gap
      qNum++;
    }
    secNum++;
    y -= 10;
  }

  if (currentPage.length > 0) pages.push(currentPage);

  // Generate PDF binary structure
  const objects = [];
  const add = content => { objects.push(content); return objects.length; };
  const catalog = add('');
  const pagesObj = add('');
  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const fontOblique = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>');

  const totalPages = pages.length;

  const kids = pages.map((pageItems, pageIdx) => {
    const streamCommands = [];

    // Header banner on every page
    streamCommands.push(
      '0.2 0.3 0.5 RG 0.95 0.96 0.98 rg',
      '40 805 515 22 re B',
      'BT',
      '/F2 8.5 Tf 0.2 0.25 0.35 rg',
      '48 812 Td (DueDilly | Counterparty Due Diligence Questionnaire (CDDQ) - 77 Questions) Tj',
      `480 812 Td (Page ${pageIdx + 1} of ${totalPages}) Tj`,
      'ET'
    );

    for (const item of pageItems) {
      if (item.type === 'header') {
        streamCommands.push(
          '0.1 0.2 0.4 rg',
          'BT /F2 15 Tf 45 765 Td (COUNTERPARTY DUE DILIGENCE QUESTIONNAIRE) Tj ET',
          'BT /F1 9 Tf 0.3 0.35 0.4 rg 45 750 Td (Official DueDilly Tri-Party Compliance Form - 77 Comprehensive Policy Questions) Tj ET',
          '0.8 0.85 0.9 RG 1 w 45 742 m 550 742 l S'
        );
      } else if (item.type === 'section_header') {
        streamCommands.push(
          '0.92 0.94 0.97 rg 0.7 0.75 0.85 RG 0.5 w',
          `45 ${item.y - 4} 505 18 re B`,
          'BT /F2 9.5 Tf 0.12 0.22 0.4 rg',
          `52 ${item.y} Td (${esc(item.title)}) Tj`,
          'ET'
        );
      } else if (item.type === 'question') {
        let curY = item.y;
        streamCommands.push('BT /F2 8.5 Tf 0.15 0.15 0.15 rg');
        for (let i = 0; i < item.lines.length; i++) {
          const font = (i === 0) ? '/F2 8.5 Tf' : '/F1 8.5 Tf';
          streamCommands.push(`${font} 50 ${curY} Td (${esc(item.lines[i])}) Tj`);
          curY -= 12;
        }
        streamCommands.push('ET');
      } else if (item.type === 'checkboxes') {
        // Draw real square checkboxes [ ] YES   [ ] NO
        // Square 1: Yes
        streamCommands.push(
          '0.4 0.4 0.4 RG 0.8 w',
          `65 ${item.y} 9 9 re S`,
          'BT /F1 8 Tf 0.2 0.2 0.2 rg',
          `78 ${item.y + 1} Td (YES) Tj ET`,
          // Square 2: No
          `125 ${item.y} 9 9 re S`,
          'BT /F1 8 Tf 0.2 0.2 0.2 rg',
          `138 ${item.y + 1} Td (NO) Tj ET`,
          // Notes underline
          '0.85 0.85 0.85 RG 0.5 w',
          `180 ${item.y + 1} m 545 ${item.y + 1} l S`,
          'BT /F3 7 Tf 0.5 0.5 0.5 rg',
          `182 ${item.y + 3} Td (If YES, provide details or reference attached schedule) Tj ET`
        );
      } else if (item.type === 'text_line') {
        streamCommands.push(
          '0.85 0.85 0.85 RG 0.5 w',
          `65 ${item.y} m 545 ${item.y} l S`
        );
      } else if (item.type === 'table_box') {
        streamCommands.push(
          '0.96 0.96 0.96 rg 0.8 0.8 0.8 RG 0.5 w',
          `65 ${item.y - 12} 480 20 re B`,
          'BT /F3 7.5 Tf 0.4 0.4 0.4 rg',
          `75 ${item.y - 4} Td ([ Structured Table: Name | Identification / Reg No | % Holding / Role | Nationality ]) Tj ET`,
          `75 ${item.y - 10} Td (Provide details below or attach corporate register extract) Tj ET`
        );
      }
    }

    // Page footer
    streamCommands.push(
      '0.8 0.8 0.8 RG 0.5 w 45 42 m 550 42 l S',
      'BT /F3 7.5 Tf 0.45 0.45 0.45 rg',
      '45 32 Td (DueDilly KYC Risk Screening - Confidential Supplier Due Diligence) Tj',
      `500 32 Td (Page ${pageIdx + 1} of ${totalPages}) Tj`,
      'ET'
    );

    const streamText = streamCommands.join('\n');
    const stream = add(`<< /Length ${Buffer.byteLength(streamText)} >>\nstream\n${streamText}\nendstream`);
    return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R /F3 ${fontOblique} 0 R >> >> /Contents ${stream} 0 R >>`);
  });

  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title (${esc('DueDilly Counterparty Due Diligence Questionnaire (CDDQ)')}) /Producer (DueDilly PDF Engine) /Author (DueDilly Compliance) >>`);

  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = Buffer.byteLength(out);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  return Buffer.from(out, 'latin1');
}

const pdfBuf = buildCddqPdf();
const outPaths = [
  path.join(__dirname, '..', 'demo_docs', 'DueDilly_Supplier_CDDQ_77_Questions.pdf'),
  path.join(__dirname, '..', 'docs', 'test-docs', 'DueDilly_Supplier_CDDQ_77_Questions.pdf'),
  path.join(process.env.HOME || '/Users/hud', 'DueDilly_Supplier_CDDQ_77_Questions.pdf')
];

for (const p of outPaths) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, pdfBuf);
  console.log(`Saved CDDQ PDF: ${p} (${pdfBuf.length} bytes)`);
}
