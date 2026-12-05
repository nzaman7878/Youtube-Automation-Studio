import { z } from 'zod';

export const NodeEnvEnum = z.enum(['development', 'test', 'production']);
export type NodeEnv = z.infer<typeof NodeEnvEnum>;

export const LlmProviderEnum = z.enum(['gemini', 'openai', 'anthropic']);
export type LlmProvider = z.infer<typeof LlmProviderEnum>;

export const EnvSchema = z
  .object({
    // App Core
    NODE_ENV: NodeEnvEnum.default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),

    // Database & Redis
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\/.+/, 'MONGODB_URI must start with mongodb:// or mongodb+srv://')
      .default('mongodb://localhost:27017/yt_automation_studio?replicaSet=rs0&directConnection=true'),
    REDIS_HOST: z.string().min(1).default('localhost'),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    REDIS_PASSWORD: z.string().optional().default('redis_dev_secret_456'),
    REDIS_URL: z.string().optional(),

    // n8n Integration & Auth Hardening
    N8N_PORT: z.coerce.number().int().positive().default(5678),
    N8N_HOST: z.string().min(1).default('localhost'),
    N8N_PROTOCOL: z.enum(['http', 'https']).default('http'),
    N8N_API_BASE_URL: z.string().url().default('http://localhost:5678'),
    N8N_WEBHOOK_URL: z.string().url().default('http://localhost:5678/'),
    N8N_API_KEY: z.string().optional(),
    N8N_WEBHOOK_SECRET: z
      .string()
      .min(16, 'N8N_WEBHOOK_SECRET must be at least 16 characters long')
      .default('dev_n8n_webhook_hmac_secret_min_32_ch'),
    N8N_ENCRYPTION_KEY: z
      .string()
      .min(16, 'N8N_ENCRYPTION_KEY must be at least 16 characters long')
      .default('dev_n8n_encryption_key_min_32_chars_key'),
    N8N_BASIC_AUTH_ACTIVE: z
      .union([z.boolean(), z.string()])
      .transform((val) => {
        if (typeof val === 'boolean') return val;
        return val.trim().toLowerCase() !== 'false' && val.trim() !== '0';
      })
      .default(true),
    N8N_BASIC_AUTH_USER: z.string().min(1).default('admin'),
    N8N_BASIC_AUTH_PASSWORD: z.string().min(8).default('admin_n8n_secret_789'),
    N8N_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),

    // Auth & JWT Security (Hard requirement: min 32 characters)
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long for cryptographic safety')
      .default('dev_jwt_access_secret_min_32_characters_random_key_1'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters long for cryptographic safety')
      .default('dev_jwt_refresh_secret_min_32_characters_random_key_2'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    // Token Encryption (Hard requirement: 64 hex characters = 256-bit key for AES-256-GCM)
    TOKEN_ENCRYPTION_KEY_HEX: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'TOKEN_ENCRYPTION_KEY_HEX must be exactly 64 hexadecimal characters (32 bytes)')
      .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),

    // Google / YouTube OAuth
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_REDIRECT_URI: z.string().url().default('http://localhost:4000/api/v1/youtube/oauth2/callback'),
    YOUTUBE_API_KEY: z.string().optional(),

    // AI Providers
    DEFAULT_LLM_PROVIDER: LlmProviderEnum.default('gemini'),
    GEMINI_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    ANTHROPIC_API_KEY: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') {
      return;
    }

    if (data.N8N_ENCRYPTION_KEY === 'dev_n8n_encryption_key_min_32_chars_key') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['N8N_ENCRYPTION_KEY'],
        message: 'N8N_ENCRYPTION_KEY must override the development default in production',
      });
    }

    if (data.N8N_WEBHOOK_SECRET === 'dev_n8n_webhook_hmac_secret_min_32_ch') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['N8N_WEBHOOK_SECRET'],
        message: 'N8N_WEBHOOK_SECRET must override the development default in production',
      });
    }

    if (
      !data.N8N_API_KEY ||
      data.N8N_API_KEY === 'n8n_internal_api_key_placeholder' ||
      data.N8N_API_KEY.trim().length < 16
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['N8N_API_KEY'],
        message: 'N8N_API_KEY must be set to a strong key (min 16 chars) in production',
      });
    }

    if (
      data.N8N_BASIC_AUTH_ACTIVE &&
      data.N8N_BASIC_AUTH_PASSWORD === 'admin_n8n_secret_789'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['N8N_BASIC_AUTH_PASSWORD'],
        message: 'N8N_BASIC_AUTH_PASSWORD must override the default password in production',
      });
    }
  })
  .transform((data) => {
    // Automatically synthesize REDIS_URL if not explicitly specified
    const authPart = data.REDIS_PASSWORD ? `:${data.REDIS_PASSWORD}@` : '';
    const redisUrl = data.REDIS_URL ?? `redis://${authPart}${data.REDIS_HOST}:${data.REDIS_PORT}`;
    return {
      ...data,
      REDIS_URL: redisUrl,
    };
  });

export type AppConfig = z.infer<typeof EnvSchema>;
