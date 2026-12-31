import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRetryableValidation } from '../src/lib/db/retryable-validation.mjs';

test('read-only database permission validation retries after a transient failure', async () => {
  let attempts = 0;
  const validate = createRetryableValidation(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('synthetic transient connection failure');
  });

  await assert.rejects(() => validate({}), /synthetic transient connection failure/);
  await validate({});
  await validate({});
  assert.equal(attempts, 2, 'failed validation retries, then successful validation is cached');
});
