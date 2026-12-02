import test, { describe, it, before } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const testDbPath = path.join(process.cwd(), 'test-database-model.sqlite');
if (fs.existsSync(testDbPath)) {
  fs.unlinkSync(testDbPath);
}
process.env.DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { initDb } = await import('../src/db.js');
initDb();

const { suggestBooking } = await import('../src/services/model.js');

describe('Model Service (Gemini 2.5 Flash)', () => {
  before(() => {
    process.env.GEMINI_API_KEY = 'test-api-key';
  });

  it('1. A valid model suggestion is accepted when fake client returns valid JSON and existing workstation', async () => {
    const fakeClient = async (url, options) => {
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      workstation_id: 1,
                      start_time: '2026-12-01T10:00:00Z',
                      end_time: '2026-12-01T12:00:00Z'
                    })
                  }
                ]
              }
            }
          ]
        })
      };
    };

    const result = await suggestBooking({ day: '2026-12-01' }, fakeClient);
    assert.strictEqual(result.source, 'model');
    assert.strictEqual(result.workstation.id, 1);
    assert.strictEqual(result.start_time, '2026-12-01T10:00:00Z');
  });

  it('2. An invalid/nonsense suggestion is rejected and fallback is used', async () => {
    const fakeClient = async (url, options) => {
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      workstation_id: 9999,
                      start_time: '2026-12-01T10:00:00Z',
                      end_time: '2026-12-01T12:00:00Z'
                    })
                  }
                ]
              }
            }
          ]
        })
      };
    };

    const result = await suggestBooking({ day: '2026-12-01' }, fakeClient);
    assert.strictEqual(result.source, 'fallback');
    assert.ok(result.workstation);
  });

  it('3. A client that never resolves times out and fallback is used', async () => {
    const fakeClient = async (url, options) => {
      return new Promise((resolve, reject) => {
        if (options?.signal) {
          if (options.signal.aborted) {
            return reject(new DOMException('The operation was aborted.', 'AbortError'));
          }
          options.signal.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }
        // Never resolves on its own; waits for AbortSignal timeout
      });
    };

    const result = await suggestBooking({ day: '2026-12-01' }, fakeClient, 50);
    assert.strictEqual(result.source, 'fallback');
  });

  it('4. Fallback is used when API key is missing', async () => {
    const originalKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const result = await suggestBooking({ day: '2026-12-01' });
    assert.strictEqual(result.source, 'fallback');

    process.env.GEMINI_API_KEY = originalKey;
  });
});
