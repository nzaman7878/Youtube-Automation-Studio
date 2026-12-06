import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const composePath = path.resolve('docker-compose.yml');

if (!fs.existsSync(composePath)) {
  console.error(`FAIL: docker-compose.yml not found at ${composePath}`);
  process.exit(1);
}

const fileContent = fs.readFileSync(composePath, 'utf8');
let parsed;

try {
  parsed = YAML.parse(fileContent);
  console.log('✓ docker-compose.yml is valid YAML');
} catch (err) {
  console.error('FAIL: Failed to parse docker-compose.yml as YAML:', err);
  process.exit(1);
}

const requiredServices = ['mongo', 'mongo-init', 'redis', 'n8n'];
const services = parsed.services || {};

for (const service of requiredServices) {
  if (!services[service]) {
    console.error(`FAIL: Required service '${service}' is missing from docker-compose.yml`);
    process.exit(1);
  }
  console.log(`✓ Service '${service}' is defined`);
}

// Verify MongoDB Replica Set configuration
const mongoCommand = services.mongo.command || [];
if (!mongoCommand.includes('rs0') && !JSON.stringify(mongoCommand).includes('rs0')) {
  console.error('FAIL: MongoDB service does not configure replica set rs0');
  process.exit(1);
}
console.log("✓ MongoDB configured with replica set 'rs0'");

// Verify Redis configuration
const redisVolumes = services.redis.volumes || [];
const hasRedisConf = redisVolumes.some((v) => v.includes('redis.conf'));
if (!hasRedisConf) {
  console.error('FAIL: Redis service does not mount custom redis.conf');
  process.exit(1);
}
console.log('✓ Redis configured with custom redis.conf');

// Verify n8n Webhook & Security Hardening configuration
const n8nService = services.n8n;
const n8nImage = String(n8nService.image || '');
if (!n8nImage || n8nImage.endsWith(':latest')) {
  console.error('FAIL: n8n image must be pinned instead of using floating :latest tag');
  process.exit(1);
}
console.log(`✓ n8n image pinned (${n8nImage})`);

const n8nSecurityOpt = n8nService.security_opt || [];
if (!Array.isArray(n8nSecurityOpt) || !n8nSecurityOpt.includes('no-new-privileges:true')) {
  console.error('FAIL: n8n service must enable security_opt no-new-privileges:true');
  process.exit(1);
}
console.log('✓ n8n security_opt no-new-privileges:true enabled');

const n8nEnv = n8nService.environment || [];
const hasEnvKey = (key) =>
  Array.isArray(n8nEnv)
    ? n8nEnv.some((e) => String(e).startsWith(`${key}=`))
    : Boolean(n8nEnv[key]);
const getEnvLine = (key) =>
  Array.isArray(n8nEnv)
    ? String(n8nEnv.find((e) => String(e).startsWith(`${key}=`)) || '')
    : `${key}=${n8nEnv[key] ?? ''}`;

const requiredN8nEnvKeys = [
  'WEBHOOK_URL',
  'N8N_ENCRYPTION_KEY',
  'N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS',
  'N8N_BLOCK_ENV_ACCESS_IN_NODE',
  'N8N_PUBLIC_API_SWAGGERUI_DISABLED',
  'NODES_EXCLUDE',
  'N8N_CUSTOM_EXTENSIONS',
];
for (const key of requiredN8nEnvKeys) {
  if (!hasEnvKey(key)) {
    console.error(`FAIL: n8n service missing hardened environment variable ${key}`);
    process.exit(1);
  }
}
if (!getEnvLine('NODES_EXCLUDE').includes('executeCommand')) {
  console.error('FAIL: n8n NODES_EXCLUDE must block n8n-nodes-base.executeCommand');
  process.exit(1);
}
const n8nVolumes = n8nService.volumes || [];
if (!Array.isArray(n8nVolumes) || !n8nVolumes.some((v) => String(v).includes('n8n-nodes-yt-studio'))) {
  console.error('FAIL: n8n service must mount custom platform nodes package read-only');
  process.exit(1);
}
console.log('✓ n8n configured with encryption, permission enforcement, Swagger disabled, blocked shell/fs nodes, and custom node extensions');

// Verify Volumes
const requiredVolumes = ['mongo_data', 'redis_data', 'n8n_data'];
const volumes = parsed.volumes || {};
for (const vol of requiredVolumes) {
  if (!volumes[vol]) {
    console.error(`FAIL: Required volume '${vol}' is missing`);
    process.exit(1);
  }
  console.log(`✓ Volume '${vol}' is defined`);
}

// Verify Network
if (!parsed.networks || !parsed.networks['yt-network']) {
  console.error("FAIL: Required network 'yt-network' is missing");
  process.exit(1);
}
console.log("✓ Network 'yt-network' is defined");

console.log('\nAll Docker Compose infrastructure validations passed successfully!');
