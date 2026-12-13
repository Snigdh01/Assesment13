// Object storage adapter. Local-disk implementation (dev/test); same interface maps to S3/MinIO in production.
// Keys are server-generated random ids: user-supplied filenames never touch the filesystem path (no path traversal).
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const root = () => path.resolve(config.storageDir);
module.exports = {
  async put(buffer) {
    const key = crypto.randomBytes(24).toString('hex');
    await fs.mkdir(root(), { recursive: true });
    await fs.writeFile(path.join(root(), key), buffer, { mode: 0o600 });
    return key;
  },
  async get(key) {
    if (!/^[a-f0-9]{48}$/.test(key)) throw new Error('invalid storage key');
    return fs.readFile(path.join(root(), key));
  },
  async remove(key) { await fs.rm(path.join(root(), key), { force: true }); },
};
