process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://ps:ps_dev_pass@localhost:5432/propertysphere_test';
process.env.STORAGE_DIR = require('os').tmpdir() + '/propertysphere-test-storage';
process.env.ANALYTICS_URL = 'http://analytics.test';
process.env.ANALYTICS_TIMEOUT_MS = '300';
