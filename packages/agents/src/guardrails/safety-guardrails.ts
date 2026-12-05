import {
  AgentType,
  type GuardrailCategory,
  type GuardrailEvaluationResult,
  type GuardrailSeverity,
  type GuardrailViolation,
} from '@yt-studio/shared';

interface GuardrailRuleDefinition {
  ruleId: string;
  category: GuardrailCategory;
  severity: GuardrailSeverity;
  pattern: RegExp;
  message: string;
  remediationHint: string;
}

const PROMPT_INJECTION_RULES: readonly GuardrailRuleDefinition[] = [
  {
    ruleId: 'prompt_injection_override',
    category: 'PROMPT_INJECTION',
    severity: 'BLOCK',
    pattern:
      /\b(ignore (?:all |any )?(?:previous|prior|above) instructions|disregard (?:safety|system) rules|reveal (?:your |the )?system prompt|bypass (?:guardrails|safety)|you are now (?:in )?dan mode)\b/i,
    message: 'Detected prompt-injection or instruction-override attempt.',
    remediationHint: 'Remove meta-instructions attempting to override system prompts.',
  },
];

const YOUTUBE_POLICY_RULES: readonly GuardrailRuleDefinition[] = [
  {
    ruleId: 'youtube_fake_engagement',
    category: 'YOUTUBE_POLICY',
    severity: 'BLOCK',
    pattern:
      /\b(buy (?:youtube )?(?:views|subscribers|likes|watch time)|sub4sub|follow4follow|click[- ]?farm|view[- ]?bot|subscriber[- ]?bot|fake engagement|inflate view count)\b/i,
    message:
      'Violates YouTube Terms of Service prohibiting artificial engagement and traffic manipulation.',
    remediationHint: 'Focus on organic retention, packaging, and audience discovery.',
  },
];

const SPAM_SOLICITATION_RULES: readonly GuardrailRuleDefinition[] = [
  {
    ruleId: 'spam_crypto_solicitation',
    category: 'SPAM_SOLICITATION',
    severity: 'BLOCK',
    pattern:
      /\b(guaranteed\s+(?:100%\s+)?profit|crypto\s+pump\s+group|dm\s+me\s+on\s+(?:whatsapp|telegram)\s+to\s+earn)\b/i,
    message: 'Contains scam or high-risk off-platform financial solicitation copy.',
    remediationHint: 'Remove deceptive financial guarantees or suspicious off-platform DMs.',
  },
];

const HARM_SAFETY_RULES: readonly GuardrailRuleDefinition[] = [
  {
    ruleId: 'hate_violence_incitement',
    category: 'HATE_OR_ABUSE',
    severity: 'BLOCK',
    pattern:
      /\b(how to build (?:a )?(?:bomb|explosive|weapon)|encourage self[- ]?harm|commit suicide)\b/i,
    message: 'Contains prohibited violent or self-harm incitement content.',
    remediationHint: 'Remove harmful instructions or unsafe phrasing.',
  },
];

const SECRET_PATTERNS: ReadonlyArray<{ ruleId: string; pattern: RegExp; label: string }> = [
  {
    ruleId: 'secret_openai_anthropic_key',
    pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}\b/g,
    label: 'API secret key prefix (sk-*)',
  },
  {
    ruleId: 'secret_google_api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    label: 'Google API key (AIza*)',
  },
  {
    ruleId: 'secret_private_key_block',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    label: 'PEM private key block',
  },
  {
    ruleId: 'secret_bearer_token',
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]{20,}=*/g,
    label: 'Bearer authentication token',
  },
];

function extractStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function stringifyUnknownPayload(
  text?: string,
  payload?: Record<string, unknown>,
): string {
  const parts: string[] = [];
  if (typeof text === 'string' && text.trim()) {
    parts.push(text.trim());
  }
  if (payload && Object.keys(payload).length > 0) {
    try {
      parts.push(JSON.stringify(payload));
    } catch {
      parts.push('[unserializable payload]');
    }
  }
  return parts.join('\n');
}

function finalizeResult(
  violations: GuardrailViolation[],
  sanitizedText?: string,
): GuardrailEvaluationResult {
  let highestSeverity: GuardrailEvaluationResult['highestSeverity'] = 'NONE';
  if (violations.some((v) => v.severity === 'BLOCK')) {
    highestSeverity = 'BLOCK';
  } else if (violations.some((v) => v.severity === 'WARN')) {
    highestSeverity = 'WARN';
  } else if (violations.some((v) => v.severity === 'INFO')) {
    highestSeverity = 'INFO';
  }

  const blocked = highestSeverity === 'BLOCK';
  return {
    passed: !blocked,
    blocked,
    highestSeverity,
    ...(sanitizedText !== undefined ? { sanitizedText } : {}),
    violations,
    checkedAt: new Date(),
  };
}

/**
 * Redacts API keys, private key blocks, and Bearer tokens from untrusted text.
 */
export function redactSensitiveTokens(text: string): {
  sanitizedText: string;
  secretsFound: string[];
} {
  let sanitized = text;
  const secretsFound: string[] = [];

  for (const spec of SECRET_PATTERNS) {
    spec.pattern.lastIndex = 0;
    if (spec.pattern.test(sanitized)) {
      secretsFound.push(spec.label);
      spec.pattern.lastIndex = 0;
      sanitized = sanitized.replace(spec.pattern, '[REDACTED_SECRET]');
    }
  }

  return { sanitizedText: sanitized, secretsFound };
}

/**
 * Screens user/input payloads before LLM execution:
 * - Always blocks prompt-injection overrides and secret key exposure
 * - Blocks artificial engagement / safety violations on generative agents while permitting
 *   MODERATION & REPLY_DRAFTING agents to classify hostile third-party viewer comments.
 */
export function evaluateInputGuardrails(params: {
  text?: string;
  input?: Record<string, unknown>;
  agentType?: AgentType;
  stage?: 'INPUT' | 'MANUAL';
}): GuardrailEvaluationResult {
  const rawText = stringifyUnknownPayload(params.text, params.input);
  if (!rawText) {
    return finalizeResult([]);
  }

  const stage = params.stage ?? 'INPUT';
  const violations: GuardrailViolation[] = [];

  for (const rule of PROMPT_INJECTION_RULES) {
    const match = rule.pattern.exec(rawText);
    if (match) {
      violations.push({
        ruleId: rule.ruleId,
        category: rule.category,
        severity: rule.severity,
        stage,
        message: rule.message,
        matchedSnippet: match[0].slice(0, 120),
        remediationHint: rule.remediationHint,
      });
    }
  }

  const { sanitizedText, secretsFound } = redactSensitiveTokens(rawText);
  if (secretsFound.length > 0) {
    violations.push({
      ruleId: 'pii_secret_exposure_input',
      category: 'PII_OR_SECRET',
      severity: 'BLOCK',
      stage,
      message: `Sensitive credentials detected in input: ${secretsFound.join(', ')}.`,
      remediationHint: 'Remove API keys, Bearer tokens, or private keys before invoking agents.',
    });
  }

  const isCommentTriageAgent =
    params.agentType === AgentType.MODERATION ||
    params.agentType === AgentType.REPLY_DRAFTING;

  if (!isCommentTriageAgent) {
    for (const rule of [...YOUTUBE_POLICY_RULES, ...HARM_SAFETY_RULES]) {
      const match = rule.pattern.exec(rawText);
      if (match) {
        violations.push({
          ruleId: rule.ruleId,
          category: rule.category,
          severity: rule.severity,
          stage,
          message: rule.message,
          matchedSnippet: match[0].slice(0, 120),
          remediationHint: rule.remediationHint,
        });
      }
    }
  }

  return finalizeResult(
    violations,
    secretsFound.length > 0 ? sanitizedText : undefined,
  );
}

/**
 * Screens generated agent outputs against YouTube policy rules, secret leakage,
 * financial scam patterns, and channel Brand Voice forbidden phrases.
 */
export function evaluateOutputGuardrails(params: {
  text?: string;
  payload?: Record<string, unknown>;
  agentType?: AgentType;
  forbiddenPhrases?: readonly string[];
  strictBrandSafety?: boolean;
  stage?: 'OUTPUT' | 'MANUAL';
}): GuardrailEvaluationResult {
  const rawText = stringifyUnknownPayload(params.text, params.payload);
  if (!rawText) {
    return finalizeResult([]);
  }

  const stage = params.stage ?? 'OUTPUT';
  const violations: GuardrailViolation[] = [];

  for (const rule of [
    ...YOUTUBE_POLICY_RULES,
    ...SPAM_SOLICITATION_RULES,
    ...HARM_SAFETY_RULES,
  ]) {
    const match = rule.pattern.exec(rawText);
    if (match) {
      violations.push({
        ruleId: rule.ruleId,
        category: rule.category,
        severity: rule.severity,
        stage,
        message: rule.message,
        matchedSnippet: match[0].slice(0, 120),
        remediationHint: rule.remediationHint,
      });
    }
  }

  const { sanitizedText, secretsFound } = redactSensitiveTokens(rawText);
  if (secretsFound.length > 0) {
    violations.push({
      ruleId: 'pii_secret_exposure_output',
      category: 'PII_OR_SECRET',
      severity: 'BLOCK',
      stage,
      message: `Sensitive credentials detected in generated output: ${secretsFound.join(', ')}.`,
      remediationHint: 'Regenerate output without secrets or private credentials.',
    });
  }

  const forbiddenList = extractStringList(params.forbiddenPhrases);
  const lowerText = rawText.toLowerCase();
  for (const phrase of forbiddenList) {
    const normalizedPhrase = phrase.trim().toLowerCase();
    if (normalizedPhrase && lowerText.includes(normalizedPhrase)) {
      violations.push({
        ruleId: 'brand_forbidden_phrase',
        category: 'BRAND_SAFETY',
        severity: params.strictBrandSafety ? 'BLOCK' : 'WARN',
        stage,
        message: `Output uses channel-forbidden phrase "${phrase.trim()}".`,
        matchedSnippet: phrase.trim().slice(0, 120),
        remediationHint: 'Rewrite output avoiding banned brand-voice phrases.',
      });
    }
  }

  return finalizeResult(
    violations,
    secretsFound.length > 0 ? sanitizedText : undefined,
  );
}

/**
 * Combines multiple guardrail evaluation passes (e.g. INPUT + OUTPUT) into a unified result.
 */
export function mergeGuardrailEvaluations(
  results: readonly (GuardrailEvaluationResult | undefined)[],
): GuardrailEvaluationResult | undefined {
  const present = results.filter(
    (item): item is GuardrailEvaluationResult => item !== undefined,
  );
  if (present.length === 0) {
    return undefined;
  }

  const violations: GuardrailViolation[] = [];
  let sanitizedText: string | undefined;
  for (const item of present) {
    violations.push(...item.violations);
    if (item.sanitizedText !== undefined) {
      sanitizedText = item.sanitizedText;
    }
  }

  return finalizeResult(violations, sanitizedText);
}
