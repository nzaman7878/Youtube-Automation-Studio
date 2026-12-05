import { runAgentEvaluationSuite } from './agent-eval-harness.js';

async function main(): Promise<void> {
  const result = await runAgentEvaluationSuite();
  console.log(
    JSON.stringify(
      {
        passedGate: result.passedGate,
        summary: result.summary,
        failedCases: result.cases.filter((c) => !c.passed),
      },
      null,
      2,
    ),
  );
  if (!result.passedGate) {
    process.exitCode = 1;
  }
}

void main();
