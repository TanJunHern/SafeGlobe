const fs = require('fs');

const md = fs.readFileSync('/tmp/cddq_grandmas_teeth.md', 'utf8');

// Convert Markdown tables and headers to clean print HTML identical to ddq-print.html
let html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Supplier CDDQ - Grandma's Teeth Consulting Pte. Ltd.</title>
<style>
@page { size: A4; margin: 14mm 16mm; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #1d1c1a;
  background: #fff;
  font-size: 9.5pt;
  line-height: 1.4;
  margin: 0;
  padding: 0;
}
.doc-head {
  border-bottom: 2px solid #1d1c1a;
  padding-bottom: 8px;
  margin-bottom: 12px;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
}
.doc-head h1 {
  margin: 0;
  font-size: 16pt;
  font-weight: 700;
  color: #1d1c1a;
}
.doc-head .meta {
  font-size: 8.5pt;
  color: #555;
}
.sub-docs {
  background: #f9f8f6;
  border: 1px solid #d9d5cb;
  padding: 8px 12px;
  margin-bottom: 14px;
  border-radius: 4px;
}
.sub-docs h3 { margin: 0 0 6px; font-size: 9pt; text-transform: uppercase; letter-spacing: 0.05em; color: #4a473f; }
.sub-docs ul { margin: 0; padding-left: 20px; font-size: 8.5pt; color: #333; }
h2 {
  font-size: 11.5pt;
  font-weight: 700;
  margin: 16px 0 6px;
  padding-bottom: 3px;
  border-bottom: 1.5px solid #1F6F6B;
  color: #1F6F6B;
  page-break-after: avoid;
  break-after: avoid;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 10px;
  font-size: 8.5pt;
  page-break-inside: auto;
}
tr {
  page-break-inside: avoid;
  break-inside: avoid;
}
th, td {
  border: 1px solid #d9d5cb;
  padding: 5px 7px;
  vertical-align: top;
  text-align: left;
}
th {
  background: #f3f1eb;
  font-weight: 600;
  text-transform: uppercase;
  font-size: 7.5pt;
  letter-spacing: 0.04em;
  color: #4a473f;
}
td.no {
  width: 32px;
  font-weight: 600;
  color: #1F6F6B;
  white-space: nowrap;
}
td.q {
  width: 48%;
  color: #222;
}
td.resp {
  color: #111;
}
.highlight-yes {
  background: #fee2e2;
  color: #991b1b;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 3px;
  display: inline-block;
}
.highlight-no {
  color: #374151;
}
.declaration-box {
  border: 1px solid #1F6F6B;
  background: #f0fdfa;
  padding: 10px 14px;
  margin-top: 14px;
  page-break-inside: avoid;
  break-inside: avoid;
}
.declaration-box h3 {
  margin: 0 0 6px;
  font-size: 10pt;
  color: #0f766e;
}
.declaration-box ol {
  margin: 0 0 10px;
  padding-left: 18px;
  font-size: 8pt;
  color: #333;
}
.sign-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 24px;
  font-size: 8.5pt;
  margin-top: 10px;
  border-top: 1px solid #d9d5cb;
  padding-top: 8px;
}
.sign-line {
  border-bottom: 1px solid #444;
  padding-bottom: 2px;
  min-height: 18px;
  font-weight: 600;
}
.sign-label {
  font-size: 7.5pt;
  color: #666;
  margin-top: 2px;
}
</style>
</head>
<body>

<div class="doc-head">
  <div>
    <h1>Supplier Due Diligence Questionnaire (CDDQ)</h1>
    <div style="font-size:10pt;font-weight:600;color:#1F6F6B;margin-top:2px">Grandma's Teeth Consulting Pte. Ltd. (UEN: 202609999W)</div>
  </div>
  <div class="meta" style="text-align:right">
    <div><b>DueDilly Reference:</b> KYC-2026-0050-GT</div>
    <div><b>Submission Date:</b> 28 Nov 2026</div>
    <div><b>Declarant:</b> Pip (Managing Director)</div>
  </div>
</div>

<div class="sub-docs">
  <h3>Supporting Documents Provided</h3>
  <ul>
    <li>[x] Certificate of incorporation / ACRA business registration profile (UEN 202609999W)</li>
    <li>[x] Register of members and beneficial ownership declaration (100% The Big Bad Wolf)</li>
    <li>[x] Identification / passport extract for Declarant (Pip) and UBO (The Big Bad Wolf)</li>
    <li>[x] Schedule of corporate operations and consulting engagements</li>
  </ul>
</div>
`;

const lines = md.split('\n');
let inTable = false;
let currentSection = '';

for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  
  if (line.startsWith('## ') && !line.includes('Declaration') && !line.includes('Supporting documents')) {
    if (inTable) { html += '</tbody></table>\n'; inTable = false; }
    currentSection = line.replace('## ', '');
    html += `<h2>${currentSection}</h2>\n`;
    continue;
  }
  
  if (line.startsWith('| No. | Question | Response |')) {
    inTable = true;
    html += `<table><thead><tr><th class="no">No.</th><th class="q">Question</th><th class="resp">Response</th></tr></thead><tbody>\n`;
    i++; // skip separator line | --- | --- | --- |
    continue;
  }
  
  if (inTable && line.startsWith('|')) {
    const parts = line.split('|').map(s => s.trim()).filter((s, idx, arr) => idx > 0 && idx < arr.length - 1);
    if (parts.length >= 3) {
      const qNo = parts[0];
      const qText = parts[1];
      let qResp = parts[2];
      
      // Highlight Section 7.1 special sanctioned Yes
      if (qNo === '7.1') {
        qResp = `<span class="highlight-yes">Yes</span> <span style="color:#b91c1c;font-size:8pt;margin-left:4px">(Declared - No explanation provided)</span>`;
      } else if (qResp === 'No') {
        qResp = `<span class="highlight-no">No</span>`;
      }
      
      html += `<tr><td class="no">${qNo}</td><td class="q">${qText}</td><td class="resp">${qResp}</td></tr>\n`;
    }
    continue;
  }
  
  if (inTable && !line.startsWith('|')) {
    html += `</tbody></table>\n`;
    inTable = false;
  }
  
  if (line.startsWith('## Declaration')) {
    if (inTable) { html += '</tbody></table>\n'; inTable = false; }
    break;
  }
}

if (inTable) { html += '</tbody></table>\n'; }

html += `
<div class="declaration-box">
  <h3>Declaration & Legal Undertaking</h3>
  <p style="font-size:8pt;margin:0 0 6px">I, the undersigned, on behalf of Grandma's Teeth Consulting Pte. Ltd. (the Supplier), declare and undertake that:</p>
  <ol>
    <li>I am authorised to complete this questionnaire and sign this declaration on the Supplier's behalf.</li>
    <li>The information given in this questionnaire and its attachments is true, complete and accurate to the best of my knowledge after making reasonable enquiries.</li>
    <li>The Supplier will notify DueDilly in writing within 30 days of any change that makes an answer inaccurate, including changes in ownership, Beneficial Owners, PEP status, Sanctions status or any new investigation.</li>
    <li>The Supplier has not offered, given or promised, and will not offer, give or promise, any bribe or improper payment in connection with its business with DueDilly.</li>
    <li>The Supplier consents to DueDilly verifying these answers, screening the Supplier and its key persons against Sanctions, PEP and Adverse Media sources on an ongoing basis.</li>
  </ol>
  
  <div class="sign-grid">
    <div>
      <div class="sign-line">Pip</div>
      <div class="sign-label">Full Name of Signatory</div>
    </div>
    <div>
      <div class="sign-line">Managing Director & Authorized Representative</div>
      <div class="sign-label">Title / Capacity</div>
    </div>
    <div>
      <div class="sign-line">Grandma's Teeth Consulting Pte. Ltd.</div>
      <div class="sign-label">Company Name</div>
    </div>
    <div>
      <div class="sign-line">28 November 2026</div>
      <div class="sign-label">Date of Digital Signature</div>
    </div>
  </div>
</div>

</body>
</html>`;

fs.writeFileSync('/tmp/cddq_meridian_style.html', html);
console.log('Saved /tmp/cddq_meridian_style.html');
