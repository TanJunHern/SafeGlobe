const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const accounts = require('../src/accounts/accountsStore');
const { screenCounterparty } = require('../src/services/screening');
const { evaluatePolicyRAG } = require('../src/services/policyRagService');
const duckScanner = require('../src/services/duckScannerService');
const answerVerification = require('../src/services/answerVerificationService');
const copilotService = require('../src/services/copilotService');
const askService = require('../src/services/askService');
const { getDb } = require('../src/db');

test('Little Red Riding Hood Scenario - Full Offline Test Suite', async (t) => {
  const db = getDb();

  await t.test('1. Employee persona defaults to Puddle', () => {
    const store = accounts.getAccountsStore();
    const emp = store.getAccountByEmail('puddle@duedilly.io');
    assert.ok(emp, 'Puddle account must exist');
    assert.equal(emp.name, 'Puddle');
    assert.equal(emp.role, 'employee');

    // Legacy fallback
    const legacy = store.getAccountByEmail('john.doe@duedilly.com');
    assert.ok(legacy, 'john.doe@duedilly.com must alias to Puddle');
    assert.equal(legacy.name, 'Puddle');
  });

  await t.test('2. Deterministic screening yields Risk 95/100 (HIGH RISK - ESCALATE)', () => {
    const hit = screenCounterparty({
      name: "Grandma's Teeth Consulting Pte. Ltd.",
      entity: 'organisation',
      jurisdiction: 'WLF',
      registration: '202609999W'
    });

    assert.equal(hit.risk, 95, 'Risk score must be exactly 95/100');
    assert.ok(hit.confidence >= 80, 'Confidence must be high');
    assert.equal(hit.breakdown.level.label, 'High', 'Level must be High');
    assert.equal(hit.route, 'Escalate', 'Route must be Escalate');

    const uboFinding = hit.breakdown.lines.find(f => f.category === 'sanctions_ubo');
    assert.ok(uboFinding, 'Must have sanctions_ubo finding (+50 pts)');
    assert.equal(uboFinding.policyClause, '§5.3');
    assert.equal(uboFinding.points, 50);

    const countryFinding = hit.breakdown.lines.find(f => f.category === 'country_prohibited');
    assert.ok(countryFinding, 'Must have country_prohibited finding (+45 pts)');
    assert.equal(countryFinding.policyClause, '§4.1');
    assert.equal(countryFinding.points, 45);
  });

  await t.test('3. Policy evaluation triggers POL-DUCK-2026-04 §4.1 and §5.3', async () => {
    const evalResult = await evaluatePolicyRAG({
      counterparty_name: "Grandma's Teeth Consulting Pte. Ltd.",
      country: 'WLF',
      attributes: {
        reg_no: '202609999W',
        directors_ubo: 'The Big Bad Wolf (100% UBO)'
      }
    });

    assert.ok(evalResult.ddq_required, 'DDQ must be required');
    const clauses = evalResult.triggered_clauses.join(' ');
    assert.match(clauses, /§4\.1/, 'Must trigger Clause 4.1 for Wolf Kingdom');
    assert.match(clauses, /§5\.3/, 'Must trigger Clause 5.3 for The Big Bad Wolf');
  });

  await t.test('4. Duck-Scanner extracts Pip, Puddle, The Big Bad Wolf, and Question 4 No', async () => {
    const cddqPath = path.join(__dirname, '..', 'docs', 'test-docs', 'CDDQ_Pip_Grandmas_Teeth.pdf');
    assert.ok(fs.existsSync(cddqPath), 'CDDQ mock pdf must exist');
    const pdfBuf = fs.readFileSync(cddqPath);

    const scanResult = await duckScanner.scan(db, {
      filename: 'CDDQ_Pip_Grandmas_Teeth.pdf',
      mimeType: 'application/pdf',
      base64Data: pdfBuf.toString('base64')
    });

    assert.ok(scanResult.success, 'Scan must succeed offline');
    assert.equal(scanResult.answers['1.1'].value, "Grandma's Teeth Consulting Pte. Ltd.");
    assert.equal(scanResult.answers['1.3'].value, '202609999W');
    assert.equal(scanResult.answers['4'].value, 'No', 'Pip must have declared No on Question 4 sanctions');
    assert.equal(scanResult.tables['2.8'][0]['Full name'], 'The Big Bad Wolf');
  });

  await t.test('5. Ask Dilly solves Little Red Riding Hood queries offline', () => {
    const qResult = askService.solveQuery("Tell me about Grandma's Teeth Consulting and The Big Bad Wolf in Wolf Kingdom");
    assert.ok(qResult.res.some(r => r.id === 'grandmas-teeth'));
    assert.match(qResult.sum, /The Big Bad Wolf/i);
    assert.match(qResult.sum, /Wolf Kingdom/i);
  });
});
