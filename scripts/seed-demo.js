#!/usr/bin/env node
/**
 * Zero-token deterministic demo seeder for DueDilly.
 * Populates data/safe_globe.db from src/db/demo-fixture.js using the app's own
 * deterministic risk scorer (src/risk/riskService.js) so Globe, Watchlist, KPIs,
 * Compliance Priority Feed, 6-Agent Pond-Guard Dossier, Ownership Trail, and
 * RIPPLES alerts stay 100% in sync at zero LLM token cost.
 *
 * Usage:
 *   npm run seed:demo
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
process.chdir(ROOT);

// Enforce zero-token offline seeding
process.env.GEMINI_API_KEY = '';
process.env.GOOGLE_API_KEY = '';
process.env.GOOGLE_GENAI_API_KEY = '';
process.env.VESSELFINDER_LOOKUP = 'off';
process.env.SAFEGLOBE_SKIP_PERSONA_SEED = '1';

const config = require('../src/config');
const { getDb } = require('../src/db');
const seedData = require('../src/db/seed-data');
const fixture = require('../src/db/demo-fixture');
const riskService = require('../src/risk/riskService');
const pondGuard = require('../src/services/pondGuardService');
const { getRules } = require('../src/risk/rulesStore');

function backupDatabase() {
  const dbPath = path.resolve(ROOT, config.databasePath || './data/safe_globe.db');
  if (!fs.existsSync(dbPath)) return null;
  const backupDir = path.join(ROOT, 'demo-data', 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dest = path.join(backupDir, `safe_globe.${stamp}.db`);
  fs.copyFileSync(dbPath, dest);
  return dest;
}

function isoDaysAgo(daysAgo) {
  const d = new Date(Date.now() - (Number(daysAgo || 0) * 86400000));
  return d.toISOString();
}

function submissionDateStr(daysAgo) {
  const d = new Date(Date.now() - (Number(daysAgo || 0) * 86400000));
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function kindOf(entityType) {
  const t = String(entityType || '').toLowerCase();
  if (t === 'vessel') return 'vessel';
  if (t === 'person') return 'person';
  return 'org';
}

function screeningResultFromBreakdown(breakdown, profile) {
  const cats = new Set((breakdown.lines || []).map(l => l.category));
  if (cats.has('sanctions_confirmed') || cats.has('sanctions_possible')) return 'Sanctions Alert';
  if (cats.has('pep_owner') || cats.has('pep_associate')) return 'PEP Alert';
  if (breakdown.risk >= 75) return 'High Risk';
  if (breakdown.risk >= 50) return 'Watchlist Match';
  return 'Clear';
}

function aiResultFromBreakdown(breakdown) {
  const label = breakdown.level && breakdown.level.label ? `${breakdown.level.label} Risk` : 'Low Risk';
  return `Confidence ${breakdown.confidence}% - ${label}`;
}

function recommendationOf(breakdown, profile) {
  if (breakdown.route === 'escalate') return { rec: 'reject', label: 'Escalate / Reject' };
  if (breakdown.route === 'investigate') return { rec: 'review', label: 'Enhanced Review' };
  if (profile.ddq_status === 'Under Review') return { rec: 'approve', label: 'Approve' };
  return { rec: 'approve', label: 'Auto-Clear' };
}

function buildFindings(db, rules, profile, readAt) {
  const idPrefix = `SEED-${profile.id}`;
  const out = [];
  let seq = 0;
  const have = new Set();

  for (const fl of profile.flags || []) {
    seq += 1;
    have.add(fl.category);
    out.push({
      id: `${idPrefix}-f${seq}`,
      category: fl.category,
      subject: profile.name,
      summary: fl.summary,
      evidence_quote: fl.quote || fl.summary,
      source_name: fl.source || 'DueDilly Demo Intelligence (demo)',
      source_url: fl.url || riskService.sourceLink(fl.source || 'Registry filings'),
      source_trust: fl.trust || 'High',
      read_at: readAt,
      match_basis: fl.match_basis || 'not_name',
      corroborating_sources: [],
      agent: fl.agent || 'sanctions',
      model_id: 'deterministic-seed',
      prompt_version: 'seed-v1'
    });
  }

  // Auto-derive country CPI finding from CPI 2025 table
  const cpiCode = profile.flag || profile.country;
  if (cpiCode && !have.has('country_cpi_low') && !have.has('country_cpi_mid')) {
    const role = kindOf(profile.entity_type) === 'vessel'
      ? 'flag state'
      : (kindOf(profile.entity_type) === 'person' ? 'country of residence' : 'country of incorporation');
    const cf = riskService.countryFinding(db, rules, [{ value: cpiCode, role }], {
      idPrefix: `${idPrefix}-country`,
      agent: 'country_contract',
      readAt
    });
    if (cf && cf.finding) {
      cf.finding.agent = 'country_contract';
      cf.finding.subject = profile.name;
      cf.finding.model_id = 'deterministic-seed';
      cf.finding.prompt_version = 'seed-v1';
      have.add(cf.finding.category);
      out.push(cf.finding);
    }
  }

  // Auto-derive high contract value (> SGD 100,000)
  const threshold = Number((rules.thresholds && rules.thresholds.contract_value_sgd) || 100000);
  if (Number(profile.contract_value || 0) > threshold && !have.has('contract_value_high')) {
    have.add('contract_value_high');
    out.push({
      id: `${idPrefix}-contract`,
      category: 'contract_value_high',
      subject: profile.name,
      summary: `Anticipated contract value SGD ${Number(profile.contract_value).toLocaleString('en-SG')} exceeds SGD ${threshold.toLocaleString('en-SG')} threshold.`,
      evidence_quote: `Anticipated contract value: SGD ${Number(profile.contract_value).toLocaleString('en-SG')}`,
      source_name: 'KYC intake form',
      source_url: `/portal/compliance?kyc=${encodeURIComponent(profile.kyc_id)}`,
      source_trust: 'High',
      read_at: readAt,
      match_basis: 'not_name',
      corroborating_sources: [],
      agent: 'country_contract',
      model_id: 'deterministic-seed',
      prompt_version: 'seed-v1'
    });
  }

  // Auto-derive broker / intermediary (§5.2)
  if (profile.relationship_type === '3rd Party Reps & Brokers' && !have.has('broker_intermediary')) {
    have.add('broker_intermediary');
    out.push({
      id: `${idPrefix}-broker`,
      category: 'broker_intermediary',
      subject: profile.name,
      summary: `Engaged as 3rd-party representative / broker (${profile.role || profile.relationship_type}).`,
      evidence_quote: `Relationship type: ${profile.relationship_type}`,
      source_name: 'KYC intake form',
      source_url: `/portal/compliance?kyc=${encodeURIComponent(profile.kyc_id)}`,
      source_trust: 'High',
      read_at: readAt,
      match_basis: 'not_name',
      corroborating_sources: [],
      agent: 'country_contract',
      model_id: 'deterministic-seed',
      prompt_version: 'seed-v1'
    });
  }

  return out;
}

function buildChecks(profile, findings, readAt) {
  const kind = kindOf(profile.entity_type);
  const kinds = pondGuard.kindsFor({ kind });
  const checks = { _kind: kind };
  for (const agentId of kinds) {
    const meta = pondGuard.AGENTS[agentId];
    const cats = new Set(meta.categories || []);
    const hits = findings.filter(f => f.agent === agentId || cats.has(f.category));
    const src = hits[0] ? hits[0].source_name : (agentId === 'adverse_media' ? 'Google Search (demo)' : 'Built-in sanctions and PEP data');
    const url = hits[0] ? hits[0].source_url : riskService.sourceLink(src);
    checks[meta.check] = {
      ran: true,
      source_name: src,
      source_url: url,
      read_at: readAt,
      result: hits.length ? `${hits.length} finding(s)` : 'Nothing found'
    };
  }
  return checks;
}

function run() {
  const backup = backupDatabase();
  if (backup) console.log(`Backup saved: ${path.relative(ROOT, backup)}`);

  const db = getDb();
  const rawDb = db.db;
  const rules = getRules(db);

  // Clean demo tables in FK-safe order (children first, entities last)
  const tablesToClear = [
    'findings',
    'risk_checks',
    'pond_guard_suggestions',
    'suggestion_outcomes',
    'alerts',
    'ownership_edges',
    'cases',
    'claims',
    'statements',
    'ddq_records',
    'ddq_verifications',
    'ddq_translations',
    'copilot_drafts',
    'kyc_requests',
    'entities'
  ];
  rawDb.exec('PRAGMA foreign_keys = OFF');
  for (const t of tablesToClear) {
    try { rawDb.prepare(`DELETE FROM ${t}`).run(); } catch (err) { console.warn(`Warn clearing ${t}:`, err.message); }
  }
  rawDb.exec('PRAGMA foreign_keys = ON');

  // Ensure CPI 2025 & base policies exist
  const cpiCount = rawDb.prepare('SELECT COUNT(*) AS c FROM cpi').get().c;
  if (cpiCount === 0) {
    const ins = rawDb.prepare('INSERT OR REPLACE INTO cpi (a3, name, score, rank) VALUES (?, ?, ?, ?)');
    for (const c of seedData.CPI_2025) ins.run(c.a3, c.name, c.score, c.rank);
  }

  const insertKyc = rawDb.prepare(`
    INSERT INTO kyc_requests (
      id, submission_date, counterparty_name, entity_type, country, relationship_type,
      contract_value, ongoing_monitoring, request_status, screening_result, ai_result,
      ai_score, ai_confidence, ai_rationale, ddq_required, ddq_status, ddq_clause,
      remarks, attributes_json, location_json, attachments_json,
      created_by_user_id, created_by_email, created_by_department,
      ip_address, client_timestamp, last_modified_by, counterparty_email,
      ddq_responses_json, compliance_notes, re_screening_result,
      created_at, updated_at, agent_json, pond_guard_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCase = rawDb.prepare(`
    INSERT OR REPLACE INTO cases (
      case_id, entity_id, owner, reviewer, status, risk, confidence, quadrant,
      decision_text, decision_reasons, evidence_sources, decision_date, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const summaryCounts = { org: 0, vessel: 0, person: 0, escalate: 0, investigate: 0, clear: 0 };

  for (const p of fixture.ALL_PROFILES) {
    const kind = kindOf(p.entity_type);
    const readAt = isoDaysAgo(p.days_ago || 1);
    const subDate = submissionDateStr(p.days_ago || 1);
    const emp = fixture.EMPLOYEES[p.submitted_by] || fixture.EMPLOYEES.puddle;

    // 1. Insert entity into `entities` (all catalog profiles visible on Globe/Watchlist when monitored, or kept in entities for lookup)
    const meta = {
      lat: p.lat,
      lng: p.lng,
      ll: [p.lng, p.lat],
      a3: p.country,
      flag: p.flag || p.country,
      imo: p.imo || '',
      vessel_type: p.vessel_type || '',
      registered_owner: p.registered_owner || '',
      commercial_operator: p.commercial_operator || '',
      address: p.address || '',
      kyc_id: p.kyc_id,
      monitored: Boolean(p.ongoing_monitoring),
      factors: (p.flags || []).map(f => ['-', f.summary]),
      findings: (p.flags || []).map(f => ({ title: f.category, detail: f.summary, src: f.source || 'Demo source' }))
    };
    db.upsertEntity({
      id: p.id,
      kind,
      name: p.name,
      short: p.short_name || p.name,
      role: p.role || p.relationship_type,
      a3: p.country,
      city: p.city || '',
      reg: p.reg_no || p.imo || '',
      risk: 0,
      conf: 90,
      owner: emp.email,
      trigger: p.summary,
      since: subDate.slice(0, 10),
      claimed: false,
      summary: p.summary,
      ...meta
    });

    // 2. Deterministic findings + checks -> single-source-of-truth scorer
    const findings = buildFindings(db, rules, p, readAt);
    const checks = buildChecks(p, findings, readAt);
    riskService.recordFindings(db, p.id, findings, { replace: true });
    db.setRiskChecks(p.id, checks);
    riskService.rescoreEntity(db, p.id);
    const breakdown = riskService.assessEntity(db, p.id);

    // 3. Seed Pond-Guard suggestion record (zero LLM tokens)
    const rec = recommendationOf(breakdown, p);
    const suggestion = pondGuard.suggestionOf(`SEED-${p.id}`, p.id, breakdown, rules, {
      kycId: p.kyc_id,
      entityKey: `${kind}:${p.name.toLowerCase()}`,
      mode: 'seeded',
      detail: {
        findingIds: findings.map(f => f.id),
        dilly: {
          ok: true,
          label: 'Pre-cached Pond-Guard assessment (demo)',
          summary: p.summary,
          nextSteps: breakdown.route === 'escalate'
            ? [{ action: 'Escalate to Senior Compliance Officer for override or rejection.', policyClauses: ['§3.2', '§4.1'] }]
            : breakdown.route === 'investigate'
              ? [{ action: 'Review DDQ disclosures and verify beneficial ownership before sign-off.', policyClauses: ['§2.1'] }]
              : [{ action: 'Auto-clear under standard monitoring thresholds.', policyClauses: [] }]
        },
        modelId: 'deterministic-seed',
        promptVersion: 'seed-v1'
      }
    });
    db.addSuggestion(suggestion);

    // 4. Insert 1:1 KYC request matching the exact computed breakdown
    const screeningResult = screeningResultFromBreakdown(breakdown, p);
    const aiResult = aiResultFromBreakdown(breakdown);
    const ddqRequired = p.ddq_status !== 'N/A' ? 1 : 0;
    const policyClauses = [...new Set((breakdown.lines || []).map(l => l.policy).filter(Boolean))];
    const ddqClause = policyClauses.length
      ? policyClauses.map(c => `Policy ${c}`).join(' · ')
      : (ddqRequired ? 'Rule §2.1: Contract value > SGD 100,000' : '');

    const attributes = kind === 'vessel'
      ? { imo: p.imo, flag: p.flag || p.country, vessel_type: p.vessel_type, registered_owner: p.registered_owner, commercial_operator: p.commercial_operator }
      : kind === 'person'
        ? { id_number: p.reg_no, role: p.role }
        : { reg_no: p.reg_no, directors_ubo: p.directors_ubo || '' };

    const location = { address: p.address || `${p.city || p.country}`, lat: p.lat, lng: p.lng };
    const agentObj = {
      intake: {
        score: breakdown.risk,
        level: breakdown.level.label,
        recommendation: rec.rec,
        recommendation_label: rec.label,
        rationale: p.summary,
        mode: 'seeded',
        model: 'deterministic-seed',
        findings: (breakdown.lines || []).map(l => ({ source: l.sourceName, text: l.summary }))
      }
    };
    const pgObj = {
      status: 'done',
      message: 'Pre-cached 6-agent Pond-Guard assessment ready (click Open 6-Agent Pond Screen to run live).',
      suggestionId: suggestion.id,
      knownAs: p.name
    };

    insertKyc.run(
      p.kyc_id,
      subDate,
      p.name,
      p.entity_type,
      p.country,
      p.relationship_type,
      Number(p.contract_value || 0),
      p.ongoing_monitoring ? 1 : 0,
      p.request_status,
      screeningResult,
      aiResult,
      breakdown.risk,
      breakdown.confidence,
      p.summary,
      ddqRequired,
      p.ddq_status,
      ddqClause,
      p.role ? `${p.role}. ${p.summary}` : p.summary,
      JSON.stringify(attributes),
      JSON.stringify(location),
      '[]',
      emp.userId,
      emp.email,
      emp.department,
      '127.0.0.1',
      readAt,
      p.request_status === 'Approved' ? 'Compliance Officer (Seed)' : emp.email,
      `compliance@${p.id.replace(/[^a-z0-9]/gi, '')}.example`,
      JSON.stringify(p.ddq_responses || {}),
      p.request_status === 'Approved' ? 'Cleared under standard onboarding policy.' : '',
      p.ddq_responses ? screeningResult : '',
      readAt,
      readAt,
      JSON.stringify(agentObj),
      JSON.stringify(pgObj)
    );

    // 5. Case row for Reviews tab
    insertCase.run(
      `CASE-${p.kyc_id}`,
      p.id,
      emp.email,
      p.request_status === 'Approved' ? 'compliance@duedilly.io' : '',
      p.request_status === 'Approved' ? 'closed' : 'open',
      breakdown.risk,
      breakdown.confidence,
      breakdown.route,
      p.summary,
      JSON.stringify((breakdown.lines || []).map(l => l.short)),
      JSON.stringify([...new Set(findings.map(f => f.source_name))]),
      p.request_status === 'Approved' ? subDate.slice(0, 10) : '',
      readAt
    );

    // 6. Coherent RIPPLES alert for High/Medium risk items (matches Watchlist & Dossier 100%)
    if (breakdown.risk >= 50) {
      const alertText = `${p.name} screened by Pond-Guard: ${breakdown.risk} of ${breakdown.cap}, ${breakdown.routeLabel}`;
      db.addAlert('Pond-Guard', p.id, alertText, breakdown.route, false);
    }

    summaryCounts[kind] += 1;
    if (breakdown.route === 'escalate') summaryCounts.escalate += 1;
    else if (breakdown.route === 'investigate') summaryCounts.investigate += 1;
    else summaryCounts.clear += 1;
  }

  // 7. Insert ownership edges (Duckling Trail)
  const insertEdge = rawDb.prepare('INSERT INTO ownership_edges (source_id, target_id, label, provenance, confidence) VALUES (?, ?, ?, ?, ?)');
  for (const [src, tgt, label, prov, conf] of fixture.EDGES) {
    insertEdge.run(src, tgt, label, prov, conf);
  }

  console.log('Seeded demo catalog cleanly (0 LLM tokens):');
  console.log(`  Profiles: ${fixture.ALL_PROFILES.length} (${summaryCounts.org} orgs, ${summaryCounts.vessel} vessels, ${summaryCounts.person} people)`);
  console.log(`  Routes:   ${summaryCounts.escalate} Escalate, ${summaryCounts.investigate} Investigate, ${summaryCounts.clear} Auto-clear/Monitor`);
  console.log(`  Edges:    ${fixture.EDGES.length} ownership links`);
}

run();
