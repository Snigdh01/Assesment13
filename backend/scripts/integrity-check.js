// Read-only data-integrity detector used during incident investigation (Assessment 15). Every check should return 0 rows.
// Usage: node scripts/integrity-check.js     (exit code 1 if any violation is found)
const { pool } = require('../src/db');
const CHECKS = {
  // Incident: "incorrect availability"
  unit_occupied_without_active_lease: `SELECT u.id FROM units u WHERE u.status='occupied' AND NOT EXISTS (SELECT 1 FROM leases l WHERE l.unit_id=u.id AND l.status='active')`,
  unit_vacant_but_active_lease_today: `SELECT u.id FROM units u JOIN leases l ON l.unit_id=u.id AND l.status='active' AND current_date BETWEEN l.start_date AND l.end_date WHERE u.status<>'occupied'`,
  published_listing_on_unavailable_unit: `SELECT l.id FROM listings l JOIN units u ON u.id=l.unit_id WHERE l.status='published' AND u.status<>'vacant'`,
  // Incident: "duplicate application"
  duplicate_live_applications: `SELECT applicant_id, unit_id FROM applications WHERE status IN ('submitted','approved') GROUP BY 1,2 HAVING count(*)>1`,
  // Incident: "failed lease workflow" / tenancy confirmed too early
  active_lease_without_signature: `SELECT id FROM leases WHERE status='active' AND signed_at IS NULL`,
  active_lease_without_approved_application: `SELECT l.id FROM leases l LEFT JOIN applications a ON a.id=l.application_id WHERE l.status='active' AND l.application_id IS NOT NULL AND a.status NOT IN ('approved','converted')`,
  active_lease_without_rent_schedule: `SELECT l.id FROM leases l WHERE l.status='active' AND NOT EXISTS (SELECT 1 FROM rent_schedule r WHERE r.lease_id=l.id)`,
  active_lease_deposit_not_held: `SELECT l.id FROM leases l JOIN deposits d ON d.lease_id=l.id WHERE l.status='active' AND l.deposit_amount>0 AND d.status='pending'`,
  stuck_pending_signature_over_14d: `SELECT id FROM leases WHERE status='pending_signature' AND created_at < now() - interval '14 days'`,
  // Incident: "rent payment mismatch"
  rent_paid_amount_differs_from_payments: `SELECT r.id FROM rent_schedule r LEFT JOIN (SELECT rent_schedule_id, sum(amount) s FROM payments WHERE status='succeeded' AND kind='rent' GROUP BY 1) p ON p.rent_schedule_id=r.id WHERE r.paid_amount <> COALESCE(p.s,0)`,
  payments_flagged_mismatch_unreviewed: `SELECT id FROM payments WHERE status IN ('mismatch','rejected_overpay')`,
  paid_instalment_underpaid: `SELECT id FROM rent_schedule WHERE status='paid' AND paid_amount < amount_due`,
  // Incident: "document exposure" — documents of other tenants fetched by people with no relationship
  document_downloads_by_unrelated_users: `SELECT a.id FROM audit_log a JOIN documents d ON d.id::text=a.entity_id JOIN leases l ON l.id=d.lease_id
      WHERE a.action='document.download' AND d.uploaded_by<>a.actor_id AND l.tenant_id<>a.actor_id
        AND NOT EXISTS (SELECT 1 FROM units u JOIN properties p ON p.id=u.property_id WHERE u.id=l.unit_id AND (p.owner_id=a.actor_id OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=a.actor_id AND s.staff_role='broker')))
        AND NOT EXISTS (SELECT 1 FROM users x WHERE x.id=a.actor_id AND x.role='admin')`,
  identity_documents_read_by_non_owner_non_tenant: `SELECT a.id FROM audit_log a JOIN documents d ON d.id::text=a.entity_id JOIN leases l ON l.id=d.lease_id JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id
      JOIN users x ON x.id=a.actor_id WHERE a.action='document.download' AND d.kind='id_proof' AND x.role<>'admin' AND a.actor_id NOT IN (l.tenant_id, p.owner_id, d.uploaded_by)`,
};
async function run(db = pool) {
  const out = [];
  for (const [name, sql] of Object.entries(CHECKS)) { const { rows } = await db.query(sql); out.push({ check: name, violations: rows.length, sample: rows.slice(0, 3) }); }
  return out;
}
module.exports = { run, CHECKS };
if (require.main === module) {
  run().then(async (r) => {
    for (const c of r) console.log(`${c.violations === 0 ? 'OK  ' : 'FAIL'} ${c.check}${c.violations ? ` (${c.violations})` : ''}`);
    await pool.end(); process.exit(r.some((c) => c.violations) ? 1 : 0);
  }).catch((e) => { console.error(e); process.exit(2); });
}
