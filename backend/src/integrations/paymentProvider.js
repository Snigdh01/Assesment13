// PAYMENT SANDBOX (MOCK). No real money moves. Mimics a PSP: create intent -> asynchronous signed webhook.
const crypto = require('crypto');
module.exports = {
  sandbox: true,
  async createIntent({ amount, currency = 'INR' }) {
    return { providerRef: `sbx_pi_${crypto.randomBytes(9).toString('hex')}`, amount, currency, sandbox: true };
  },
};
