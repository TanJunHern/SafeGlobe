const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const kycService = require('../services/kycService');
const { authenticate, requireRole } = require('../middleware/auth');
const complianceAgent = require('../agents/complianceAgent');
const vesselFinder = require('../services/vesselFinderService');
const gmailService = require('../services/gmailService');
const config = require('../config');

// Mount auth middleware across KYC routes
router.use(authenticate);

// Row-level scoping: a signed-in employee only ever sees their own rows.
// Requests carrying no identity at all (legacy API callers) keep the unscoped view.
function isScopedEmployee(req) {
  return req.user.role === 'employee' && !req.user.anonymous;
}

/**
 * GET /api/kyc/my-requests
 * Employee scoped requests: strictly filtered by session email (WHERE created_by_email == session.email)
 */
// Adds the DDQ duck row (per-section completeness) to a request sent to the UI
function withDucks(request) {
  try {
    return Object.assign({}, request, { ddq_ducks: require('../services/ddqService').ddqDuckSummary(request) });
  } catch (err) {
    return request;
  }
}

router.get('/my-requests', (req, res) => {
  try {
    const db = getDb();
    const filter = {
      status: req.query.status || 'all',
      entity_type: req.query.entity_type || 'all',
      search: req.query.search || '',
      created_by_email: req.user.email
    };
    const requests = db.getAllKycRequests(filter).map(withDucks);
    res.json({
      success: true,
      scoped_user: req.user.email,
      count: requests.length,
      requests
    });
  } catch (err) {
    console.error('Error fetching employee KYC requests:', err);
    res.status(500).json({ error: 'Failed to retrieve employee requests', message: err.message });
  }
});

/**
 * GET /api/kyc
 * Global / triage view for Compliance Officers, with optional scope filter
 */
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const scope = req.query.scope;
    const filter = {
      status: req.query.status || 'all',
      entity_type: req.query.entity_type || 'all',
      search: req.query.search || ''
    };

    if (scope === 'my' || isScopedEmployee(req)) {
      filter.created_by_email = req.user.email;
    }

    const requests = db.getAllKycRequests(filter).map(withDucks);
    res.json({
      success: true,
      user_role: req.user.role,
      count: requests.length,
      requests
    });
  } catch (err) {
    console.error('Error fetching KYC requests:', err);
    res.status(500).json({ error: 'Failed to retrieve KYC requests', message: err.message });
  }
});

/**
 * GET /api/kyc/export-excel
 * Streams real Microsoft Excel (.xlsx) file with visible data + hidden audit trail
 */
router.get('/export-excel', async (req, res) => {
  try {
    const db = getDb();
    const filter = {
      status: req.query.status || 'all',
      entity_type: req.query.entity_type || 'all',
      search: req.query.search || ''
    };
    if (req.query.scope === 'my' || isScopedEmployee(req)) {
      filter.created_by_email = req.user.email;
    }

    const requests = db.getAllKycRequests(filter);
    const workbook = await kycService.generateKycExcelWorkbook(requests);

    const filename = `DueDilly_KYC_Requests_${new Date().toISOString().substring(0, 10)}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Error streaming Excel workbook:', err);
    res.status(500).json({ error: 'Failed to export Excel file', message: err.message });
  }
});

/**
 * GET /api/kyc/export
 * Backwards-compatible CSV export with UTF-8 BOM
 */
router.get('/export', (req, res) => {
  try {
    const db = getDb();
    const filter = {
      status: req.query.status || 'all',
      entity_type: req.query.entity_type || 'all',
      search: req.query.search || ''
    };
    if (req.query.scope === 'my' || isScopedEmployee(req)) {
      filter.created_by_email = req.user.email;
    }

    const requests = db.getAllKycRequests(filter);
    const csvContent = kycService.exportKycCsv(requests);

    const filename = `DueDilly_KYC_Requests_${new Date().toISOString().substring(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  } catch (err) {
    console.error('Error exporting KYC requests:', err);
    res.status(500).json({ error: 'Failed to export KYC requests', message: err.message });
  }
});

/**
 * POST /api/kyc/extract-document
 * Multimodal file extraction via Gemini 2.5 Flash
 */
router.post('/extract-document', require('../middleware/rateLimit').aiRateLimit, async (req, res) => {
  try {
    const { filename, fileContent, mimeType, base64Data } = req.body;
    const result = await kycService.extractDocumentData({
      filename: filename || 'corporate_profile.pdf',
      fileContent: fileContent || '',
      mimeType: mimeType || 'application/pdf',
      base64Data: base64Data || ''
    });

    res.json(result);
  } catch (err) {
    console.error('Error extracting KYC document:', err);
    res.status(500).json({ error: 'Failed to extract document', message: err.message });
  }
});

/**
 * GET /api/kyc/:id
 * Retrieve specific KYC request by ID
 */
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const request = db.getKycRequestById(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    if (isScopedEmployee(req) && (request.created_by_email || '').toLowerCase() !== req.user.email) {
      return res.status(403).json({ error: 'Access denied', message: 'Employees can only view their own KYC requests' });
    }
    res.json({
      success: true,
      request: withDucks(request)
    });
  } catch (err) {
    console.error('Error retrieving KYC request:', err);
    res.status(500).json({ error: 'Failed to retrieve KYC request', message: err.message });
  }
});

/**
 * GET /api/kyc/:id/ddq
 * Questionnaire snapshot + counterparty answers, for the review drawer and the PDF copy
 */
router.get('/:id/ddq', (req, res) => {
  try {
    const db = getDb();
    const request = db.getKycRequestById(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    if (isScopedEmployee(req) && (request.created_by_email || '').toLowerCase() !== req.user.email) {
      return res.status(403).json({ error: 'Access denied', message: 'Employees can only view DDQs for their own requests' });
    }
    const bundle = db.getKycDdqBundle(request.id) || {};
    const submitted = Object.keys(request.ddq_responses || {}).length > 0;
    res.json({
      success: true,
      submitted,
      request: {
        id: request.id,
        counterparty_name: request.counterparty_name,
        counterparty_email: request.counterparty_email,
        entity_type: request.entity_type,
        country: request.country,
        request_status: request.request_status,
        ddq_status: request.ddq_status,
        ddq_clause: request.ddq_clause,
        submitted_at: request.ddq_submitted_at || null
      },
      template: bundle.template,
      responses: submitted ? request.ddq_responses : null
    });
  } catch (err) {
    console.error('Error fetching DDQ document:', err);
    res.status(500).json({ error: 'Failed to retrieve DDQ', message: err.message });
  }
});

/**
 * GET /api/kyc/:id/ddq/documents/:index
 * Downloads a supporting document the counterparty attached to its DDQ
 */
router.get('/:id/ddq/documents/:index', async (req, res) => {
  try {
    const db = getDb();
    const request = db.getKycRequestById(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    if (isScopedEmployee(req) && (request.created_by_email || '').toLowerCase() !== req.user.email) {
      return res.status(403).json({ error: 'Access denied', message: 'Employees can only view documents for their own requests' });
    }
    const doc = ((request.ddq_responses || {}).documents || {})[req.params.index];
    const buffer = doc && doc.key
      ? await require('../services/documentStorage').readDdqDocument({ kycId: request.id, key: doc.key })
      : null;
    if (!buffer) {
      return res.status(404).json({ error: 'Document not found' });
    }
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(doc.filename || 'document').replace(/"/g, '')}"`);
    res.send(buffer);
  } catch (err) {
    console.error('Error downloading DDQ document:', err);
    res.status(500).json({ error: 'Failed to download document', message: err.message });
  }
});

/**
 * POST /api/kyc and POST /api/kyc/submit
 * Create and submit KYC request with automated Policy RAG check and signed DDQ link
 */
const submitKycHandler = async (req, res) => {
  try {
    const userContext = {
      userId: req.user.userId || 'EMP-1042',
      email: req.user.email || 'john.doe@duedilly.com',
      department: req.user.department || 'Procurement & Logistics',
      ip: req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1',
      clientTimestamp: req.headers['x-client-timestamp'] || new Date().toISOString()
    };

    // Vessels: the IMO number must exist on VesselFinder before the request is accepted
    const checks = {};
    if (req.body.entity_type === 'Vessel') {
      let attrs = req.body.attributes || {};
      if (typeof attrs === 'string') { try { attrs = JSON.parse(attrs); } catch (e) { attrs = {}; } }
      const imo = req.body.imo_number || attrs.imo;
      if (!String(imo || '').trim()) {
        return res.status(400).json({ error: 'IMO check failed', message: 'An IMO number is required to screen a vessel' });
      }
      checks.vessel = await vesselFinder.lookup(imo);
      if (checks.vessel.status === 'invalid' || checks.vessel.status === 'not_found') {
        return res.status(400).json({ error: 'IMO check failed', message: checks.vessel.message, imo_check: checks.vessel.status, source: checks.vessel.source_url });
      }
    }

    let created = kycService.createKycRequest(req.body, userContext, checks);
    // Ongoing monitoring: keep the schedule (frequency, dates, sources) chosen on the intake form
    if (created.ongoing_monitoring && req.body.monitoring && typeof req.body.monitoring === 'object') {
      const monitoring = require('../services/monitoringService');
      const schedule = monitoring.normalizeSchedule(req.body.monitoring);
      created = getDb().setKycMonitoring(created.id, Object.assign(schedule, { updated_by: userContext.email, updated_at: new Date().toISOString() }), true);
    }
    // Compliance Agent: intake scoring + investigation (stored now, model-written detail follows)
    const agent = await complianceAgent.runIntake(created.id, { enrich: 'background' }).catch(err => {
      console.error('Compliance Agent intake failed:', err.message);
      return null;
    });
    // Pond-Guard at the first instance: the agents screen the request in the background; this never waits for them
    let pond_guard = null;
    try { pond_guard = kycService.requestScreening(getDb(), created); } catch (err) { console.error('Pond-Guard not started:', err.message); }
    const newRequest = Object.assign({}, created, { agent, pond_guard });
    res.status(201).json({
      success: true,
      message: 'KYC Request registered successfully',
      request: newRequest
    });
  } catch (err) {
    console.error('Error creating KYC request:', err);
    res.status(400).json({ error: 'Failed to create KYC request', message: err.message });
  }
};

router.post('/', submitKycHandler);
router.post('/submit', submitKycHandler);

/**
 * POST /api/kyc/:id/triage
 * Compliance officer one-click triage: Approve, Reject, or Request More Info
 */
const TRIAGE_STATUS = {
  'Approve': 'Approved',
  'Reject': 'Rejected',
  'Bounce Back': 'Pending DDQ',
  'Request More Info': 'Pending DDQ',
  'Request Info': 'Pending DDQ'
};

router.post('/:id/triage', requireRole('compliance_officer'), (req, res) => {
  try {
    const { action, notes = '' } = req.body;
    const status = TRIAGE_STATUS[action];
    if (!status) {
      return res.status(400).json({ error: 'Action is required (Approve, Reject, Bounce Back)' });
    }

    const db = getDb();
    const existing = db.getKycRequestById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'KYC request not found' });
    }

    const reviewer = `${req.user.name} (Compliance Officer)`;
    const bouncing = status === 'Pending DDQ';
    if (bouncing && !existing.ddq_link) {
      return res.status(400).json({ error: 'This request has no questionnaire to send back' });
    }

    // Bouncing re-opens the questionnaire with the points to clarify; approval closes it out
    let ddqStatus = null;
    if (bouncing) ddqStatus = 'Returned to Counterparty';
    else if (existing.ddq_required && status === 'Approved' && existing.ddq_status === 'Under Review') ddqStatus = 'Completed';

    if (bouncing) {
      const bundle = db.getKycDdqBundle(existing.id) || {};
      const validIds = new Set(((bundle.template && bundle.template.sections) || []).flatMap(s => s.questions.map(q => q.id)).concat('documents'));
      const issues = (Array.isArray(req.body.issues) ? req.body.issues : [])
        .map(i => ({ question_id: String((i && i.question_id) || '').slice(0, 24), note: String((i && i.note) || '').trim().slice(0, 600) }))
        .filter(i => validIds.has(i.question_id) && i.note);
      const round = ((existing.ddq_responses && existing.ddq_responses.bounce_history) || []).length + 1;
      db.setKycDdqBounce(existing.id, { round, note: String(notes).trim().slice(0, 1200), issues, by: reviewer, at: new Date().toISOString() });
      // The counterparty continues from the answers they already gave
      if (existing.ddq_responses && existing.ddq_responses.format === 'template-v1') {
        const { ubo_list, pep_declared, litigation_declared, sanctions_declared, conflict_declared, yes_answers, ...draft } = existing.ddq_responses;
        db.saveKycDdqDraft(existing.id, draft);
      }
    }

    // Kept next to what Dilly had suggested, so the two can be compared (Reviews > Dilly learns)
    try { require('../learning/agreement').recordDecision(db, existing, status, reviewer); } catch (err) { console.error('Decision not recorded for the agreement measure:', err.message); }

    const updated = db.updateKycDecision(req.params.id, {
      status,
      notes,
      reviewer,
      ddqStatus
    });
    // Approved + Ongoing Monitoring pins the counterparty on the globe; anything else removes it
    kycService.syncMonitoredEntity(updated);

    res.json({
      success: true,
      message: `KYC request updated to ${status}`,
      request: updated
    });
  } catch (err) {
    console.error('Error triaging KYC request:', err);
    res.status(500).json({ error: 'Failed to triage KYC request', message: err.message });
  }
});

/**
 * GET /api/kyc/:id/pond-guard
 * Where the Pond-Guard screening of this request stands, and what Dilly suggested. Officers also see the runs left today.
 * Resolves stored Pond-Guard findings under either `kyc-<id>` or a linked counterparty entity on the globe,
 * returning `{ run: null }` (HTTP 200) when no run has been recorded yet.
 */
function buildPondGuardRun(db, request) {
  const pondGuard = require('../services/pondGuardService');
  const riskService = require('../risk/riskService');
  const { getRules } = require('../risk/rulesStore');
  const kycEntityId = `kyc-${String(request.id).toLowerCase()}`;
  const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const targetName = normName(request.counterparty_name);
  const entities = db.getAllEntities();
  const matchedEntity = entities.find(e => e.id === kycEntityId)
    || (targetName ? entities.find(e => normName(e.name) === targetName) : null)
    || null;
  const linkedEntityId = matchedEntity ? matchedEntity.id : kycEntityId;
  const candidates = [...new Set([kycEntityId, matchedEntity && matchedEntity.id].filter(Boolean))];

  let sourceId = null;
  let records = [];
  let checks = null;
  let breakdown = null;
  let suggestion = null;
  for (const cid of candidates) {
    const recs = db.getFindingRecords(cid) || [];
    const chk = db.getRiskChecks(cid);
    const sug = pondGuard.latestSuggestion(db, cid);
    const bd = riskService.assessEntity(db, cid);
    if (recs.length || (chk && Object.keys(chk).some(k => k !== '_kind')) || sug) {
      sourceId = cid;
      records = recs;
      checks = chk || {};
      breakdown = bd;
      suggestion = sug;
      break;
    }
  }
  if (!sourceId) {
    return { entityId: linkedEntityId, run: null, suggestion: null };
  }

  const kind = String(request.entity_type || '').toLowerCase() === 'vessel'
    ? 'vessel'
    : (matchedEntity ? matchedEntity.kind : 'org');
  const kinds = pondGuard.kindsFor({ kind });
  const rules = getRules(db);
  const agents = kinds.map(agentId => {
    const meta = pondGuard.AGENTS[agentId];
    const cats = new Set(meta.categories || []);
    const chk = checks[meta.check] || null;
    const agentFindings = records
      .filter(r => r.finding && (r.finding.agent === agentId || cats.has(r.finding.category)))
      .map(r => {
        const f = r.finding;
        const accepted = r.status === 'accepted';
        return {
          id: f.id,
          category: accepted ? f.category : '',
          short: accepted ? ((rules.rowById[f.category] || {}).short || f.category) : 'Not counted',
          summary: f.summary || '',
          quote: f.evidence_quote || '',
          sourceName: f.source_name || '',
          sourceUrl: f.source_url || '',
          accepted,
          reason: r.reason || ''
        };
      });
    return {
      id: agentId,
      label: meta.label,
      state: 'done',
      ok: chk ? chk.ran !== false : true,
      note: chk && chk.result ? chk.result : '',
      findings: agentFindings
    };
  });
  return {
    entityId: linkedEntityId,
    suggestion,
    run: {
      entityId: sourceId,
      mode: (suggestion && suggestion.mode) || 'stored',
      agents,
      breakdown,
      dilly: (suggestion && suggestion.detail && suggestion.detail.dilly) || null
    }
  };
}

function pondGuardView(req, request) {
  const db = getDb();
  const pondGuard = require('../services/pondGuardService');
  const resolved = buildPondGuardRun(db, request);
  const out = {
    entityId: resolved.entityId,
    run: resolved.run,
    state: request.pond_guard || null,
    suggestion: resolved.suggestion
  };
  if (req.user.role === 'compliance_officer') {
    const s = pondGuard.status(db);
    out.runs = { left: s.left, dailyCap: s.dailyCap };
  }
  return out;
}
const ownRequest = (req, request) => !(isScopedEmployee(req) && (request.created_by_email || '').toLowerCase() !== req.user.email);

router.get('/:id/pond-guard', (req, res) => {
  const request = getDb().getKycRequestById(req.params.id);
  if (!request) return res.json({ success: true, run: null, state: null, entityId: null, suggestion: null });
  if (!ownRequest(req, request)) return res.status(403).json({ error: 'Access denied', message: 'Employees can only view their own KYC requests' });
  res.json(Object.assign({ success: true, request: withDucks(request) }, pondGuardView(req, request)));
});

/**
 * POST /api/kyc/:id/pond-guard   { force?: true }
 * Runs the 6-agent Pond-Guard screening for this KYC request and returns the updated breakdown.
 */
router.post('/:id/pond-guard', require('../middleware/rateLimit').aiRateLimit, async (req, res) => {
  try {
    const db = getDb();
    const request = db.getKycRequestById(req.params.id);
    if (!request) return res.status(404).json({ error: 'KYC request not found' });
    if (!ownRequest(req, request)) return res.status(403).json({ error: 'Access denied', message: 'Employees can only view their own KYC requests' });
    const force = req.user.role === 'compliance_officer' && (req.body ? req.body.force !== false : true);
    await kycService.screenRequest(db, request.id, { force });
    const after = db.getKycRequestById(request.id);
    res.json(Object.assign({ success: true, ran: true, request: withDucks(after) }, pondGuardView(req, after)));
  } catch (err) {
    console.error('Pond-Guard screening failed:', err);
    res.status(err.status || 500).json({ error: 'Screening could not finish', message: 'The first result stays. Please try again.' });
  }
});

/**
 * POST /api/kyc/:id/screen-now   { force?: true }
 * Runs the Pond-Guard screening of this request inside this call and answers when it is done.
 * A request still marked "screening" is run here if the background run did not start (on Cloud Run the CPU is
 * only there during a request). force: a compliance officer asks for a fresh run; nothing is reused.
 */
router.post('/:id/screen-now', require('../middleware/rateLimit').aiRateLimit, async (req, res) => {
  try {
    const db = getDb();
    const request = db.getKycRequestById(req.params.id);
    if (!request) return res.status(404).json({ error: 'KYC request not found' });
    if (!ownRequest(req, request)) return res.status(403).json({ error: 'Access denied', message: 'Employees can only view their own KYC requests' });
    const force = Boolean(req.body && req.body.force) && req.user.role === 'compliance_officer';
    const pending = request.pond_guard && request.pond_guard.status === 'screening';
    if (force || pending) await kycService.screenRequest(db, request.id, { force });
    const after = db.getKycRequestById(request.id);
    res.json(Object.assign({ success: true, ran: Boolean(force || pending), request: withDucks(after) }, pondGuardView(req, after)));
  } catch (err) {
    console.error('Pond-Guard screen-now failed:', err);
    res.status(err.status || 500).json({ error: 'Screening could not finish', message: 'The first result stays. Please try again.' });
  }
});

/**
 * POST /api/kyc/:id/agent/run   { stage: 'intake' | 'ddq_review' }
 * Re-runs the Compliance Agent for a request and waits for the full (model-assisted) result
 */
router.post('/:id/agent/run', requireRole('compliance_officer'), async (req, res) => {
  try {
    const db = getDb();
    if (!db.getKycRequestById(req.params.id)) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    const stage = req.body && req.body.stage;
    if (stage !== 'ddq_review') await complianceAgent.runIntake(req.params.id);
    if (stage !== 'intake') await complianceAgent.runDdqReview(req.params.id);
    res.json({ success: true, agent: db.getKycRequestById(req.params.id).agent });
  } catch (err) {
    console.error('Error running Compliance Agent:', err);
    res.status(500).json({ error: 'Compliance Agent failed', message: err.message });
  }
});

/**
 * POST /api/kyc/:id/send-ddq   { accessToken?, note? }
 * Dispatches the signed one-time DDQ guest link to the counterparty.
 * With accessToken (gmail.send, from the browser's Google pop-up) the link is emailed from the signed-in person's own
 * Gmail, with their note. Without it the DDQ is only marked as sent and the link is there to copy.
 */
router.post('/:id/send-ddq', async (req, res) => {
  try {
    const db = getDb();
    const existing = db.getKycRequestById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    if (isScopedEmployee(req) && (existing.created_by_email || '').toLowerCase() !== req.user.email) {
      return res.status(403).json({ error: 'Access denied', message: 'Employees can only dispatch DDQs for their own requests' });
    }
    if (!existing.ddq_required || !existing.ddq_link) {
      return res.status(400).json({ error: 'No DDQ is required for this request' });
    }

    const { accessToken, note } = req.body || {};
    let delivery = { sent: false, reason: 'Not emailed. Copy the link and send it yourself.' };
    if (accessToken) {
      const link = `${config.publicBaseUrl || `${req.protocol}://${req.get('host')}`}${existing.ddq_link}`;
      try {
        delivery = await gmailService.sendDdqEmail({ accessToken, user: req.user, request: existing, link, note });
      } catch (err) {
        return res.status(err.status || 502).json({ error: 'DDQ email not sent', code: err.code, message: err.message });
      }
      db.recordKycDdqEmail(existing.id, { ...delivery, sentBy: req.user.name });
    }

    const updated = existing.ddq_status === 'Triggered'
      ? db.markKycDdqSent(existing.id, req.user.name)
      : db.getKycRequestById(existing.id);

    res.json({
      success: true,
      message: delivery.sent
        ? `DDQ emailed to ${delivery.to} from ${delivery.from}`
        : `DDQ marked as sent to ${updated.counterparty_email || 'the counterparty'}. Copy the link to send it.`,
      delivery,
      ddq_link: updated.ddq_link,
      request: updated
    });
  } catch (err) {
    console.error('Error dispatching DDQ link:', err.message);
    res.status(500).json({ error: 'Failed to dispatch DDQ link', message: err.message });
  }
});

/**
 * PATCH /api/kyc/:id/status
 * Update status of KYC request
 */
router.patch('/:id/status', (req, res) => {
  try {
    const { status, last_modified_by, notes } = req.body;
    if (!status) {
      return res.status(400).json({ error: 'Status is required' });
    }
    const db = getDb();
    const modifier = last_modified_by || req.user.name || 'Compliance Officer';
    const updated = notes
      ? db.updateKycDecision(req.params.id, { status, notes, reviewer: modifier })
      : db.updateKycRequestStatus(req.params.id, status, modifier);

    if (!updated) {
      return res.status(404).json({ error: 'KYC request not found' });
    }
    kycService.syncMonitoredEntity(updated);
    res.json({
      success: true,
      message: `KYC Request updated to ${status}`,
      request: updated
    });
  } catch (err) {
    console.error('Error updating KYC request status:', err);
    res.status(500).json({ error: 'Failed to update KYC request', message: err.message });
  }
});

module.exports = router;
