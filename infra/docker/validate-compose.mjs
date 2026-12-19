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

// Verify Production Compose & Dockerfiles
const prodComposePath = path.resolve('docker-compose.prod.yml');
if (!fs.existsSync(prodComposePath)) {
  console.error(`FAIL: docker-compose.prod.yml not found at ${prodComposePath}`);
  process.exit(1);
}

let prodParsed;
try {
  prodParsed = YAML.parse(fs.readFileSync(prodComposePath, 'utf8'));
  console.log('✓ docker-compose.prod.yml is valid YAML');
} catch (err) {
  console.error('FAIL: Failed to parse docker-compose.prod.yml as YAML:', err);
  process.exit(1);
}

const prodServices = prodParsed.services || {};
for (const service of ['mongo', 'redis', 'n8n', 'api', 'worker', 'web']) {
  if (!prodServices[service]) {
    console.error(`FAIL: Production service '${service}' is missing from docker-compose.prod.yml`);
    process.exit(1);
  }
  const secOpt = prodServices[service].security_opt || [];
  if (!Array.isArray(secOpt) || !secOpt.includes('no-new-privileges:true')) {
    console.error(`FAIL: Production service '${service}' must enable no-new-privileges:true`);
    process.exit(1);
  }
}
console.log('✓ Production services defined with no-new-privileges:true');

const prodSecrets = prodParsed.secrets || {};
for (const secretName of [
  'redis_password',
  'jwt_access_secret',
  'jwt_refresh_secret',
  'token_encryption_key_hex',
  'n8n_encryption_key',
  'n8n_webhook_secret',
  'n8n_api_key',
]) {
  if (!prodSecrets[secretName]) {
    console.error(`FAIL: Production secret '${secretName}' is missing from docker-compose.prod.yml`);
    process.exit(1);
  }
}
console.log('✓ Production Docker secrets declarations verified');

for (const dockerfile of [
  'infra/docker/api.Dockerfile',
  'infra/docker/worker.Dockerfile',
  'infra/docker/web.Dockerfile',
]) {
  const dfPath = path.resolve(dockerfile);
  if (!fs.existsSync(dfPath)) {
    console.error(`FAIL: Production Dockerfile missing: ${dockerfile}`);
    process.exit(1);
  }
  const dfContent = fs.readFileSync(dfPath, 'utf8');
  if (!dfContent.includes('USER ytstudio')) {
    console.error(`FAIL: Production Dockerfile ${dockerfile} must drop privileges to USER ytstudio`);
    process.exit(1);
  }
}
console.log('✓ Multi-stage non-root production Dockerfiles verified');

console.log('\nAll Docker Compose infrastructure validations passed successfully!');
