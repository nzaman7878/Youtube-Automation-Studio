import { app } from './app.js';
import { config } from './config.js';
import { logger } from './logger/index.js';
import { initializeRedisRateLimitStore } from './services/rate-limit-store.js';
import { initializeRedisQuotaStore } from './services/quota-store.js';

if (config.NODE_ENV !== 'test') {
  void initializeRedisRateLimitStore();
  void initializeRedisQuotaStore();
  app.listen(config.PORT, () => {
    logger.info(
      `YT Automation Studio API server running on port ${config.PORT} [${config.NODE_ENV}]`,
    );
  });
}

export default app;
