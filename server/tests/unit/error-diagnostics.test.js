import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeErrorDiagnostic } from '../../src/utils/error-diagnostics.js';

test('redacts credentials embedded in error messages and stacks', () => {
  const error = new Error("Can't reach postgresql://app:super-secret@db:5432/careerpilot");
  const diagnostic = safeErrorDiagnostic(error);

  assert.equal(diagnostic.errorName, 'Error');
  assert.doesNotMatch(diagnostic.message, /super-secret/);
  assert.match(diagnostic.message, /postgresql:\/\/\[REDACTED\]@db:5432\/careerpilot/);
  assert.doesNotMatch(diagnostic.stack, /super-secret/);
});

test('preserves useful non-secret error fields', () => {
  const error = Object.assign(new Error('connection failed'), { code: 'P1001', type: 'entity.parse.failed' });
  const diagnostic = safeErrorDiagnostic(error);

  assert.equal(diagnostic.errorCode, 'P1001');
  assert.equal(diagnostic.errorType, 'entity.parse.failed');
});

test('handles non-Error values without throwing', () => {
  assert.deepEqual(safeErrorDiagnostic('boom'), { errorName: 'UnknownError' });
});
