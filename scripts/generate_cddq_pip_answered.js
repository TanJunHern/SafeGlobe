const fs = require('fs');
const path = require('path');
const { getActiveTemplate } = require('../src/services/ddqTemplateService');

function buildAnsweredCddqPdf() {
  const template = getActiveTemplate();
  
  const pages = [];
  let currentPage = [];
  let y = 780;

  function newPage() {
    if (currentPage.length > 0) pages.push(currentPage);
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
    if (y - needed < 50) newPage();
  }

  // Header / Title block
  currentPage.push({ type: 'header' });
  y -= 60;

  // Specific preset answers for Grandma's Teeth Consulting by Pip
  const specificTextAnswers = {
    '1.1': "Grandma's Teeth Consulting Pte. Ltd.",
    '1.2': "None (previously operating as Forest Advisory Partners)",
    '1.3': "202609999W / GST: M90382910X",
    '1.4': "Private Limited Company (Pte. Ltd.)",
    '1.5': "Wolf Kingdom / 14 January 2026",
    '1.6': "100 Wolf Pack Den Road, Howling Woods, Wolf Kingdom",
    '1.7': "Same as registered address",
    '1.8': "https://www.grandmasteeth.example",
    '1.9': "Management Consulting; Forestry & Ecosystem Strategic Advisory",
    '1.10': "Strategic Management Consulting Services to DueDilly Procurement",
    '1.11': "Wolf Kingdom, Singapore, Malaysia",
    '1.12': "12 full-time consultants",
    '1.13': "SGD 1,500,000 - SGD 3,000,000",
    '1.16': "Bank of Wolf Kingdom, Central Den Branch (Country: Wolf Kingdom)",
    '1.17': "Pip, Managing Director & Authorized Representative (pip@grandmasteeth.example, +65 8123 4567)",
    '2.1': "Wolf Kingdom Forestry Holdings Ltd. (Wolf Kingdom)",
    '2.2': "The Big Bad Wolf (100% Ultimate Beneficial Owner, Wolf Kingdom)"
  };

  const tableAnswers = {
    '2.7': "The Big Bad Wolf | WLF-ID-001 | 100% Ordinary Shares | Nationality: Wolf Kingdom",
    '2.8': "The Big Bad Wolf | 100% Direct & Indirect Beneficial Ownership | Prohibited UBO | Wolf Kingdom",
    '2.9': "Pip (Managing Director & Legal Declarant) | The Big Bad Wolf (Governing Director)"
  };

  let secNum = 1;
  for (const s of template.sections) {
    checkY(45);
    currentPage.push({
      type: 'section_header',
      y: y,
      title: `SECTION ${secNum}: ${s.title.toUpperCase()}`
    });
    y -= 22;

    let qNum = 1;
    for (const q of s.questions) {
      const qCode = `${secNum}.${qNum}`;
      const qText = q.text || '';
      const wrappedQ = wrap(`${qCode}  ${qText}`, 78);
      
      const isYesNo = q.type === 'yesno';
      const isTable = q.type === 'table';

      let answerData = {};
      if (isYesNo) {
        // Section 7.1 is the single sanctioned question answered YES (with no explanation)
        if (qCode === '7.1') {
          answerData = { yesSelected: true, explanation: '' }; // Only one sanctioned, NO explanation!
        } else {
          answerData = { yesSelected: false, explanation: '' }; // All other yesno answered NO
        }
      } else if (isTable) {
        answerData = { text: tableAnswers[qCode] || "Declared in statutory register." };
      } else {
        answerData = { text: specificTextAnswers[qCode] || "Standard verified corporate operating detail." };
      }

      let itemHeight = (wrappedQ.length * 13) + (isYesNo ? 20 : isTable ? 28 : 22);
      checkY(itemHeight);

      currentPage.push({
        type: 'question',
        y: y,
        lines: wrappedQ,
        qCode: qCode
      });
      y -= (wrappedQ.length * 13);

      if (isYesNo) {
        currentPage.push({
          type: 'checkboxes_answered',
          y: y,
          yesSelected: answerData.yesSelected,
          explanation: answerData.explanation
        });
        y -= 18;
      } else if (isTable) {
        currentPage.push({
          type: 'table_answered',
          y: y,
          text: answerData.text
        });
        y -= 26;
      } else {
        currentPage.push({
          type: 'text_answered',
          y: y,
          text: answerData.text
        });
        y -= 18;
      }

      y -= 5;
      qNum++;
    }
    secNum++;
    y -= 10;
  }

  // Final Sign-off block
  checkY(90);
  currentPage.push({
    type: 'signoff',
    y: y
  });

  if (currentPage.length > 0) pages.push(currentPage);

  // PDF Structure Generation
  const objects = [];
  const add = content => { objects.push(content); return objects.length; };
  const catalog = add('');
  const pagesObj = add('');
  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const fontOblique = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>');
  const fontBoldOblique = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique >>');

  const totalPages = pages.length;

  const kids = pages.map((pageItems, pageIdx) => {
    const streamCommands = [];

    // Header banner
    streamCommands.push(
      '0.2 0.3 0.5 RG 0.95 0.96 0.98 rg',
      '40 805 515 22 re B',
      'BT /F2 8.5 Tf 0.2 0.25 0.35 rg',
      '48 812 Td (DueDilly | Completed CDDQ - Grandma\\\'s Teeth Consulting Pte. Ltd. (Declarant: Pip)) Tj',
      `480 812 Td (Page ${pageIdx + 1} of ${totalPages}) Tj`,
      'ET'
    );

    for (const item of pageItems) {
      if (item.type === 'header') {
        streamCommands.push(
          '0.1 0.2 0.4 rg',
          'BT /F2 15 Tf 45 765 Td (COMPLETED COUNTERPARTY DUE DILIGENCE QUESTIONNAIRE (CDDQ)) Tj ET',
          'BT /F2 9 Tf 0.2 0.3 0.5 rg 45 750 Td (Target Counterparty: Grandma\\\'s Teeth Consulting Pte. Ltd. (UEN: 202609999W)) Tj ET',
          'BT /F1 8.5 Tf 0.3 0.35 0.4 rg 45 738 Td (Declarant / Submitter: Pip (Authorized Representative) | Requested by: Puddle (DueDilly)) Tj ET',
          '0.8 0.85 0.9 RG 1 w 45 730 m 550 730 l S'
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
      } else if (item.type === 'checkboxes_answered') {
        if (item.yesSelected) {
          // YES IS CHECKED (Sanctions 7.1)
          // Box Yes (filled with checkmark)
          streamCommands.push(
            '0.8 0.2 0.2 RG 0.95 0.9 0.9 rg 1 w',
            `65 ${item.y} 10 10 re B`,
            'BT /F2 8 Tf 0.8 0.1 0.1 rg',
            `67 ${item.y + 2} Td (X) Tj`,
            `78 ${item.y + 2} Td (YES [AFFIRMATIVE DISCLOSURE]) Tj ET`,
            // Box No (unfilled)
            '0.5 0.5 0.5 RG 0.5 w',
            `215 ${item.y} 10 10 re S`,
            'BT /F1 8 Tf 0.3 0.3 0.3 rg',
            `228 ${item.y + 2} Td (NO) Tj ET`,
            // Underline with explicit "(NO EXPLANATION PROVIDED BY DECLARANT)"
            '0.85 0.85 0.85 RG 0.5 w',
            `260 ${item.y + 2} m 545 ${item.y + 2} l S`,
            'BT /F4 7.5 Tf 0.7 0.2 0.2 rg',
            `265 ${item.y + 4} Td ([Affirmative answer declared with NO supporting explanation provided]) Tj ET`
          );
        } else {
          // NO IS CHECKED
          streamCommands.push(
            // Box Yes (unfilled)
            '0.6 0.6 0.6 RG 0.5 w',
            `65 ${item.y} 9 9 re S`,
            'BT /F1 8 Tf 0.4 0.4 0.4 rg',
            `77 ${item.y + 1} Td (YES) Tj ET`,
            // Box No (filled with checkmark)
            '0.2 0.4 0.7 RG 0.92 0.95 0.98 rg 0.8 w',
            `115 ${item.y} 9 9 re B`,
            'BT /F2 7.5 Tf 0.1 0.3 0.6 rg',
            `117 ${item.y + 1} Td (X) Tj`,
            `128 ${item.y + 1} Td (NO) Tj ET`,
            // Clean empty note line
            '0.9 0.9 0.9 RG 0.5 w',
            `160 ${item.y + 1} m 545 ${item.y + 1} l S`
          );
        }
      } else if (item.type === 'text_answered') {
        streamCommands.push(
          '0.97 0.98 0.99 rg 0.8 0.85 0.9 RG 0.5 w',
          `65 ${item.y - 3} 480 14 re B`,
          'BT /F2 8 Tf 0.1 0.2 0.3 rg',
          `70 ${item.y} Td (${esc(item.text)}) Tj ET`
        );
      } else if (item.type === 'table_answered') {
        streamCommands.push(
          '0.95 0.96 0.98 rg 0.75 0.8 0.88 RG 0.5 w',
          `65 ${item.y - 8} 480 18 re B`,
          'BT /F2 8 Tf 0.1 0.25 0.4 rg',
          `70 ${item.y - 2} Td (${esc(item.text)}) Tj ET`
        );
      } else if (item.type === 'signoff') {
        streamCommands.push(
          '0.92 0.95 0.98 rg 0.6 0.7 0.85 RG 0.8 w',
          `45 ${item.y - 65} 505 60 re B`,
          'BT /F2 9.5 Tf 0.1 0.2 0.4 rg',
          `55 ${item.y - 15} Td (DECLARATION, LEGAL VERIFICATION & DIGITAL SIGNATURE) Tj ET`,
          'BT /F1 8 Tf 0.25 0.25 0.25 rg',
          `55 ${item.y - 28} Td (I hereby declare that the 77 responses provided above are complete, true and accurate.) Tj`,
          `55 ${item.y - 40} Td (Declarant / Submitter: Pip | Position: Managing Director & Authorized Representative) Tj`,
          `55 ${item.y - 52} Td (Entity: Grandma\\\'s Teeth Consulting Pte. Ltd. | Date: 2026-11-28 | Signature Status: Cryptographically Signed) Tj`,
          'ET'
        );
      }
    }

    // Page footer
    streamCommands.push(
      '0.8 0.8 0.8 RG 0.5 w 45 42 m 550 42 l S',
      'BT /F3 7.5 Tf 0.45 0.45 0.45 rg',
      '45 32 Td (DueDilly KYC Risk Screening - Confidential Completed Vendor Questionnaire) Tj',
      `500 32 Td (Page ${pageIdx + 1} of ${totalPages}) Tj`,
      'ET'
    );

    const streamText = streamCommands.join('\n');
    const stream = add(`<< /Length ${Buffer.byteLength(streamText)} >>\nstream\n${streamText}\nendstream`);
    return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R /F3 ${fontOblique} 0 R /F4 ${fontBoldOblique} 0 R >> >> /Contents ${stream} 0 R >>`);
  });

  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title (${esc("Completed CDDQ - Grandma's Teeth Consulting Pte. Ltd. (Pip)")}) /Author (${esc("Pip")}) /Producer (${esc("DueDilly Questionnaire Engine")}) >>`);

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

const pdfBuf = buildAnsweredCddqPdf();
const outPaths = [
  path.join(__dirname, '..', 'demo_docs', 'CDDQ_Pip_Grandmas_Teeth.pdf'),
  path.join(__dirname, '..', 'docs', 'test-docs', 'CDDQ_Pip_Grandmas_Teeth.pdf'),
  path.join(process.env.HOME || '/Users/hud', 'demo_docs', 'CDDQ_Pip_Grandmas_Teeth.pdf'),
  path.join(process.env.HOME || '/Users/hud', 'CDDQ_Pip_Grandmas_Teeth.pdf')
];

for (const p of outPaths) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, pdfBuf);
  console.log(`Updated CDDQ PDF: ${p} (${pdfBuf.length} bytes)`);
}

// Also update the companion text file
const textReport = `COUNTERPARTY DUE DILIGENCE QUESTIONNAIRE (CDDQ) - COMPLETED 77 RESPONSES

Target Counterparty: Grandma's Teeth Consulting Pte. Ltd.
Registration Number (UEN): 202609999W
Country of Incorporation: Wolf Kingdom
Declarant: Pip (Authorized Representative & Managing Director)
Beneficial Ownership: 100% Owned by The Big Bad Wolf (Watchlist Reference: WLF-001)

SECTION 1: COMPANY INFORMATION (1.1 - 1.17)
- 1.1 Full registered name: Grandma's Teeth Consulting Pte. Ltd.
- 1.2 Trading names: None (previously operating as Forest Advisory Partners)
- 1.3 Registration number / Tax ID: 202609999W / GST: M90382910X
- 1.4 Legal form: Private Limited Company (Pte. Ltd.)
- 1.5 Country and date of incorporation: Wolf Kingdom / 14 January 2026
- 1.6 Registered address: 100 Wolf Pack Den Road, Howling Woods, Wolf Kingdom
- 1.7 Principal place of business: Same as registered address
- 1.8 Company website: https://www.grandmasteeth.example
- 1.9 Principal business activities: Management Consulting; Forestry & Ecosystem Strategic Advisory
- 1.10 Goods or services: Strategic Management Consulting Services to DueDilly Procurement
- 1.11 Operating countries: Wolf Kingdom, Singapore, Malaysia
- 1.12 Number of employees: 12 full-time consultants
- 1.13 Annual revenue: SGD 1,500,000 - SGD 3,000,000
- 1.14 Listed on stock exchange: [NO]
- 1.15 Licensed/regulated: [NO]
- 1.16 Settlement Bank: Bank of Wolf Kingdom, Central Den Branch
- 1.17 Compliance contact: Pip (pip@grandmasteeth.example, +65 8123 4567)

SECTION 2: OWNERSHIP STRUCTURE (2.1 - 2.9)
- 2.1 Immediate parent: Wolf Kingdom Forestry Holdings Ltd.
- 2.2 Ultimate parent / UBO: The Big Bad Wolf (100% Ultimate Beneficial Owner, Wolf Kingdom)
- 2.3 Nominee / bearer shares: [NO]
- 2.4 Trust / foundation shareholder: [NO]
- 2.5 Ownership changed in last 3 years: [NO]
- 2.6 Ownership chart attached: [YES]
- 2.7 Shareholders holding 10%+: The Big Bad Wolf | 100% Ordinary Shares | Nationality: Wolf Kingdom
- 2.8 Beneficial Owners (25%+): The Big Bad Wolf | 100% Direct & Indirect Beneficial Ownership
- 2.9 Directors and Senior Management: Pip (Managing Director) | The Big Bad Wolf (Governing Director)

SECTION 3: GOVERNMENT RELATIONS (3.1 - 3.8)
- 3.1 Owned/controlled by Government / SOE: [NO]
- 3.2 PEP / Government official director/shareholder: [NO]
- 3.3 Family member / close associate of PEP: [NO]
- 3.4 Public office held in last 3 years: [NO]
- 3.5 Dealing with Government officials: [NO]
- 3.6 Intermediaries to deal with government: [NO]
- 3.7 Government contracts > 25% revenue: [NO]
- 3.8 Political contributions: [NO]

SECTION 4: CONFLICT OF INTEREST (4.1 - 4.6)
- 4.1 DueDilly director/employee connection: [NO]
- 4.2 DueDilly shareholding/payments: [NO]
- 4.3 Former DueDilly employees hired: [NO]
- 4.4 Gifts/hospitality given to DueDilly: [NO]
- 4.5 Other conflict of interest: [NO]
- 4.6 Written conflict process: [NO]

SECTION 5: VIOLATIONS & INTEGRITY (5.1 - 5.13)
- 5.1 Bribery or corruption: [NO]
- 5.2 Fraud or tax evasion: [NO]
- 5.3 Money laundering / terrorist financing: [NO]
- 5.4 Sanctions breach: [NO]
- 5.5 Competition / antitrust breaches: [NO]
- 5.6 Forced labour / human rights abuses: [NO]
- 5.7 Environmental or safety breaches: [NO]
- 5.8 Data protection breaches: [NO]
- 5.9 Debarment / public tender suspension: [NO]
- 5.10 Regulatory enforcement actions: [NO]
- 5.11 Ongoing investigations / material litigation: [NO]
- 5.12 Insolvency / receivership: [NO]
- 5.13 Adverse media awareness: [NO]

SECTION 6: COMPANY PROCEDURES (6.1 - 6.14)
- 6.1 Code of conduct: [NO]
- 6.2 Anti-bribery policy: [NO]
- 6.3 Gifts & hospitality policy: [NO]
- 6.4 AML/CFT policy: [NO]
- 6.5 Sanctions compliance policy: [NO]
- 6.6 Supplier due diligence: [NO]
- 6.7 Whistleblowing channel: [NO]
- 6.8 Named compliance officer: [NO]
- 6.9 Compliance staff training: [NO]
- 6.10 Financial audit: [NO]
- 6.11 Books & records for 5+ years: [YES]
- 6.12 Data protection policy: [NO]
- 6.13 ISO certifications: [NO]
- 6.14 Subcontracting DueDilly work: [NO]

SECTION 7: SANCTIONS EXPOSURE (7.1 - 7.10)
- 7.1 Sanctions Listing (Supplier, parent, subsidiary, director, Senior Management, or UBO listed on Sanctions List): [YES] (AFFIRMATIVE DISCLOSURE - NO EXPLANATION PROVIDED)
- 7.2 50%+ owned by sanctioned parties: [NO]
- 7.3 Located in Sanctioned Jurisdiction: [NO]
- 7.4 Business with Sanctioned Jurisdiction in last 5 years: [NO]
- 7.5 Goods/payments sourced from Sanctioned Jurisdiction: [NO]
- 7.6 Export control items: [NO]
- 7.7 Owns/operates vessels: [NO]
- 7.8 Vessel calls to sanctioned ports: [NO]
- 7.9 Bank/insurer termination: [NO]
- 7.10 Sanctions screening system: [NO]

LEGAL DECLARATION:
Digitally signed by: Pip, Managing Director & Authorized Representative
Entity: Grandma's Teeth Consulting Pte. Ltd.
`;

const textPaths = [
  path.join(__dirname, '..', 'demo_docs', 'CDDQ_Pip_Grandmas_Teeth.txt'),
  path.join(__dirname, '..', 'docs', 'test-docs', 'CDDQ_Pip_Grandmas_Teeth.txt'),
  path.join(process.env.HOME || '/Users/hud', 'demo_docs', 'CDDQ_Pip_Grandmas_Teeth.txt')
];

for (const tp of textPaths) {
  fs.mkdirSync(path.dirname(tp), { recursive: true });
  fs.writeFileSync(tp, textReport);
  console.log(`Updated CDDQ Text: ${tp}`);
}
