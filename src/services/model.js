import { getAllWorkstations, getWorkstationById } from '../data/labs.js';
import { getAvailableWorkstations } from './labs.js';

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

  const getFallbackSuggestion = async () => {
    const workstations = await getAllWorkstations();
    const fallbackWs = workstations[0] || null;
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
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;

    const requestSuggestion = async () => {
      const response = await client(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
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
      });
      if (!response.ok) throw new Error(`Provider error: ${response.status}`);
      const data = await response.json();
      const [candidate] = data.candidates;
      const [part] = candidate.content.parts;
      const candidateText = part.text;
      const jsonMatch = candidateText.match(/\{[\s\S]*\}/);
      return JSON.parse(jsonMatch ? jsonMatch[0] : candidateText);
    };
    const parsed = await Promise.race([requestSuggestion(), timeoutPromise])
      .finally(() => clearTimeout(timeoutId));

    const suggestedWsId = parsed.workstation_id || parsed.id;
    if (!suggestedWsId) {
      throw new Error('Invalid model suggestion: missing workstation_id');
    }

    const realWs = await getWorkstationById(suggestedWsId);
    if (!realWs) {
      throw new Error('Invalid model suggestion: workstation does not exist');
    }

    return {
      workstation: realWs,
      start_time: parsed.start_time || `${request?.day || new Date().toISOString().split('T')[0]}T09:00:00Z`,
      end_time: parsed.end_time || `${request?.day || new Date().toISOString().split('T')[0]}T11:00:00Z`,
      source: 'model'
    };

  } catch {
    return getFallbackSuggestion();
  }
}

// The browser uses structured input only. Any candidate displayed here is checked
// against current availability and can never create a booking.
export async function suggestAvailableBooking(input, user, client = fetch) {
  if (!user || user.role !== 'student') {
    const error = new Error('Sign in as a student to request a booking suggestion.');
    error.status = user ? 403 : 401;
    throw error;
  }

  const start = new Date(input.start_time);
  const end = new Date(input.end_time);
  if (!(start > new Date() && end > start)) {
    const error = new Error('Choose a future start time and a later end time.');
    error.status = 422;
    throw error;
  }

  const preferredId = input.workstation_id ? String(input.workstation_id) : '';
  const day = start.toISOString().slice(0, 10);
  const range = { day, start_time: start.toISOString(), end_time: end.toISOString() };
  const checkAvailability = async () => {
    const labs = await getAvailableWorkstations(range);
    return labs.flatMap(lab => lab.workstations)
      .filter(ws => !preferredId || String(ws.id) === preferredId)
      .sort((left, right) => left.id - right.id);
  };
  const available = await checkAvailability();
  if (available.length === 0) return { workstation: null, source: 'fallback' };

  const { workstation, start_time, end_time, source } = await suggestBooking({
    ...range, workstation_ids: available.map(ws => ws.id),
  }, client);
  const current = await checkAvailability();
  if (source === 'model') {
    const matching = current.find(ws => ws.id === workstation.id);
    const proposedStart = new Date(start_time);
    const proposedEnd = new Date(end_time);
    if (matching && proposedStart >= start && proposedEnd > proposedStart && proposedEnd <= end) {
      return { workstation: matching, start_time, end_time, source };
    }
  }

  return { ...range, workstation: current[0] || null, source: 'fallback' };
}
