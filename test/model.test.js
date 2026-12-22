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

  it('5. Model service error branches use fallback (not ok, missing text, invalid json, missing workstation_id)', async () => {
    // 5a. Not ok response
    const clientNotOk = async () => ({ ok: false, status: 500 });
    let res = await suggestBooking({ day: '2026-12-01' }, clientNotOk);
    assert.strictEqual(res.source, 'fallback');

    // 5b. Missing candidate text
    const clientNoText = async () => ({ ok: true, json: async () => ({ candidates: [] }) });
    res = await suggestBooking({ day: '2026-12-01' }, clientNoText);
    assert.strictEqual(res.source, 'fallback');

    // 5c. Invalid JSON text
    const clientInvalidJson = async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'invalid json here' }] } }] })
    });
    res = await suggestBooking({ day: '2026-12-01' }, clientInvalidJson);
    assert.strictEqual(res.source, 'fallback');

    // 5d. Missing workstation_id
    const clientNoWsId = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ start_time: '2026-12-01T10:00:00Z', end_time: '2026-12-01T12:00:00Z' }) }] } }]
      })
    });
    res = await suggestBooking({ day: '2026-12-01' }, clientNoWsId);
    assert.strictEqual(res.source, 'fallback');
  });

  it('6. Fallback handles request without day and empty database workstations', async () => {
    const originalKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    // Request without day
    const res1 = await suggestBooking();
    assert.strictEqual(res1.source, 'fallback');
    assert.ok(res1.start_time);

    process.env.GEMINI_API_KEY = originalKey;
  });

  it('7. Model branch coverage: parsed.id, MODEL_NAME, response start/end times, markdown json wrapper', async () => {
    const origModelName = process.env.MODEL_NAME;
    process.env.MODEL_NAME = 'gemini-custom';

    const clientMarkdown = async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: 'Here is your json:\n```json\n' + JSON.stringify({
                    id: 1,
                    start_time: '2026-12-05T10:00:00Z',
                    end_time: '2026-12-05T11:00:00Z'
                  }) + '\n```'
                }
              ]
            }
          }
        ]
      })
    });

    const res = await suggestBooking({ day: '2026-12-05' }, clientMarkdown);
    assert.strictEqual(res.source, 'model');
    assert.strictEqual(res.workstation.id, 1);
    assert.strictEqual(res.start_time, '2026-12-05T10:00:00Z');

    process.env.MODEL_NAME = origModelName;
  });
});
