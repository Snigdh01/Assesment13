// E-SIGNATURE SANDBOX (MOCK). Creates a fake envelope id; completion arrives as a signed webhook.
// Deliberately produces NO legally binding signature (see assessment 08).
const crypto = require('crypto');
module.exports = {
  sandbox: true,
  async createEnvelope(lease) {
    return { envelopeId: `sbx_env_${crypto.randomBytes(9).toString('hex')}`, leaseId: lease.id, sandbox: true, legallyBinding: false };
  },
};
