import { getAllWorkstations, getWorkstationById } from '../data/labs.js';

/**
 * Suggests a workstation booking using Gemini 2.5 Flash with fallback, timeout, and validation.
 * @param {Object} request - e.g. { day, time_range, requirements }
 * @param {Function} [client=fetch] - Injectable fetch client for testing
 * @param {number} [timeoutMs=5000] - Timeout in milliseconds
 * @returns {Object} Suggested booking/workstation option
 */
export async function suggestBooking(request, client = fetch, timeoutMs = 5000) {
  const apiKey = process.env.GEMINI_API_KEY;
  const modelName = process.env.MODEL_NAME || 'gemini-2.5-flash';

  const getFallbackSuggestion = () => {
    const workstations = getAllWorkstations();
    const fallbackWs = workstations[0] || { id: 1, lab_id: 1, name: 'Workstation 1' };
    const defaultDay = request?.day || new Date().toISOString().split('T')[0];
    return {
      workstation: fallbackWs,
      start_time: `${defaultDay}T09:00:00Z`,
      end_time: `${defaultDay}T11:00:00Z`,
      source: 'fallback'
    };
  };

  if (!apiKey) {
    return getFallbackSuggestion();
  }

  const controller = new AbortController();
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(new Error('Operation timed out'));
    }, timeoutMs);
  });

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

    const response = await Promise.race([
      client(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Suggest a lab workstation booking for request: ${JSON.stringify(request)}. Return JSON with workstation_id, start_time, end_time.`
                }
              ]
            }
          ]
        }),
        signal: controller.signal
      }),
      timeoutPromise
    ]);

    if (!response.ok) {
      throw new Error(`Provider error: ${response.status}`);
    }

    const data = await response.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) {
      throw new Error('Invalid model response structure');
    }

    let parsed;
    try {
      const jsonMatch = candidateText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[0]);
      } else {
        parsed = JSON.parse(candidateText);
      }
    } catch {
      throw new Error('Invalid model suggestion JSON');
    }

    const suggestedWsId = parsed.workstation_id || parsed.id;
    if (!suggestedWsId) {
      throw new Error('Invalid model suggestion: missing workstation_id');
    }

    const realWs = getWorkstationById(suggestedWsId);
    if (!realWs) {
      throw new Error('Invalid model suggestion: workstation does not exist');
    }

    return {
      workstation: realWs,
      start_time: parsed.start_time || `${request?.day || new Date().toISOString().split('T')[0]}T09:00:00Z`,
      end_time: parsed.end_time || `${request?.day || new Date().toISOString().split('T')[0]}T11:00:00Z`,
      source: 'model'
    };

  } catch (error) {
    return getFallbackSuggestion();
  } finally {
    clearTimeout(timeoutId);
  }
}
