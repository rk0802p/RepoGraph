import { createApp } from './app.js';
import { config, validateConfig } from './config/index.js';
import { sweepOrphanedCloneDirs } from './services/remoteRepoService.js';

const validation = validateConfig(config);
if (!validation.valid) {
  const errorMessage = `[Config Error] Invalid configuration detected:\n${validation.errors
    .map((err) => `  - ${err}`)
    .join('\n')}`;
  console.error(errorMessage);
  if (config.isServerless) {
    throw new Error(errorMessage);
  }
  process.exit(1);
}

if (validation.warnings.length > 0) {
  for (const warn of validation.warnings) {
    console.warn(`[Config Warning] ${warn}`);
  }
}

const app = createApp();
void sweepOrphanedCloneDirs().catch(() => undefined);

if (!config.isServerless) {
  const server = app.listen(config.port, config.host, () => {
    console.log(`\n======================================================`);
    console.log(`🚀 RepoGraph API running on http://${config.host}:${config.port}`);
    console.log(`📍 Environment: ${config.nodeEnv}`);
    console.log(`📁 Workspace: ${config.repositoryWorkspace}`);
    console.log(`📡 Health Check: http://${config.host}:${config.port}/api/health`);
    console.log(`======================================================\n`);
  });

  // Graceful shutdown
  function shutdown(signal: string) {
    console.log(`\nReceived ${signal}. Gracefully shutting down...`);
    server.close(() => {
      console.log('RepoGraph API server closed.');
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export default app;
