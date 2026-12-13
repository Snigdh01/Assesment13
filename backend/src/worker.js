// Background worker: overdue marking, lease expiry, notification outbox dispatch.
// Uses BullMQ repeatable jobs when REDIS_URL is set; otherwise falls back to in-process timers (single instance).
const config = require('./config');
const logger = require('./logger');
const { pool } = require('./db');
const { runJob, markOverdueRent, expireLeases, dispatchNotifications } = require('./services/jobs');
const JOBS = { 'mark-overdue': [markOverdueRent, 3600e3], 'expire-leases': [expireLeases, 3600e3], 'dispatch-notifications': [dispatchNotifications, 5e3] };
const timers = [];
async function main() {
  if (config.redisUrl) {
    const { Queue, Worker } = require('bullmq');
    const IORedis = require('ioredis');
    const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });   // required by BullMQ workers
    const queue = new Queue('propertysphere', { connection });
    for (const [name, [, every]] of Object.entries(JOBS)) await queue.add(name, {}, { repeat: { every }, removeOnComplete: 100, removeOnFail: 100, jobId: name });
    const w = new Worker('propertysphere', (job) => runJob(job.name, JOBS[job.name][0]), { connection });
    timers.push({ close: async () => { await w.close(); await queue.close(); connection.disconnect(); } });
    logger.info('worker started (BullMQ)');
  } else {
    for (const [name, [fn, every]] of Object.entries(JOBS)) timers.push(setInterval(() => runJob(name, fn), every));
    logger.info('worker started (in-process timers, no REDIS_URL)');
  }
}
main().catch((e) => { logger.error('worker failed to start', { error: e.message }); process.exit(1); });
['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, async () => {
  await Promise.all(timers.map((t) => (t.close ? t.close() : clearInterval(t))));
  await pool.end().catch(() => {}); process.exit(0);
}));
