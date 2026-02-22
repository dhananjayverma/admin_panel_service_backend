
const https = require('https');
const GROQ_HOST = 'api.groq.com';
const GROQ_PATH = '/openai/v1/chat/completions';
const MODEL = 'llama-3.1-8b-instant';

const OPENAI_HOST = 'api.openai.com';
const OPENAI_VISION_MODEL = 'gpt-4o';
const FALLBACK_NO_VISION = 'Image analysis needs OPENAI_API_KEY in backend .env. For now, describe your report in Ask AI or Smart Search.';
const OPENAI_QUOTA_MSG = 'OpenAI API isn’t available for this key right now (no credits or billing not set up).\n\n• To fix: open https://platform.openai.com/account/billing — add a payment method so the API can be used (you may still have $0 spend).\n• Or skip the image: describe your report in **Ask AI** or **Smart Search** and we’ll suggest the right service.';

function groqRequest(body) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(body);
    const req = https.request(
      {
        hostname: GROQ_HOST,
        path: GROQ_PATH,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          'Authorization': `Bearer ${(process.env.GROQ_API_KEY || '').trim()}`,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error(data || 'Invalid response'));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

async function generateContent(prompt, options = {}) {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    return { error: 'GROQ_API_KEY not configured in .env. Get a free key at https://console.groq.com' };
  }
  try {
    const data = await groqRequest({
      model: MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxOutputTokens ?? 1024,
    });
    if (data.error) {
      return { error: data.error.message || data.error.code || 'Groq API error' };
    }
    const text = data.choices?.[0]?.message?.content || '';
    return { text: text.trim() };
  } catch (e) {
    return { error: e.message || 'Failed to call Groq' };
  }
}

async function suggestServiceFromSymptom(symptomText) {
  const prompt = `You are a health booking assistant. The user describes their symptom or need in plain language (possibly Hindi or English). Suggest exactly ONE of these service types: doctor, nurse, compounder, massage_therapist, physiotherapist, ambulance. Reply in this exact JSON format only, no other text: {"serviceType":"<one of the list>","reason":"<one short sentence in English explaining why>"}. If it is an emergency (heart attack, accident, severe bleeding, unconscious), suggest ambulance. If unclear, suggest doctor. User input: ${String(symptomText).slice(0, 500)}`;
  const result = await generateContent(prompt, { temperature: 0.3 });
  if (result.error) return result;
  try {
    const json = JSON.parse(result.text.replace(/[\s\S]*?(\{[\s\S]*\})[\s\S]*/, '$1'));
    const allowed = ['doctor', 'nurse', 'compounder', 'massage_therapist', 'physiotherapist', 'ambulance'];
    const serviceType = allowed.includes(json.serviceType) ? json.serviceType : 'doctor';
    return { serviceType, reason: json.reason || 'Suggested based on your description.' };
  } catch (_) {
    return { serviceType: 'doctor', reason: result.text?.slice(0, 200) || 'Suggested: Doctor (general).' };
  }
}

/** Health report image analysis: OpenAI vision (gpt-4o). */
function openaiRequest(body, apiKey) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(body);
    const req = https.request(
      {
        hostname: OPENAI_HOST,
        path: '/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          'Authorization': `Bearer ${apiKey}`,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error(data || 'Invalid response'));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

async function explainHealthReport(imageBase64, mimeType = 'image/jpeg') {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    return { text: FALLBACK_NO_VISION };
  }
  const prompt = 'This is a health document (prescription, lab report, or medical note). In 2–4 short paragraphs in simple English (or Hindi if preferred), explain what it says: main findings, medicines if any, and what the patient should do. Be concise and clear. Do not diagnose; only summarize what is written.';
  const imageUrl = `data:${mimeType || 'image/jpeg'};base64,${imageBase64}`;
  const body = {
    model: OPENAI_VISION_MODEL,
    max_tokens: 1024,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageUrl } },
        ],
      },
    ],
  };
  try {
    const data = await openaiRequest(body, apiKey);
    if (data.error) {
      const msg = data.error.message || '';
      const isQuota = msg.includes('exceeded your current quota') || msg.includes('quota') || msg.includes('insufficient_quota') || (data.error.code === 'insufficient_quota');
      if (isQuota) return { text: OPENAI_QUOTA_MSG };
      return { text: msg || 'OpenAI error. Try again or describe in Ask AI.' };
    }
    const text = data.choices?.[0]?.message?.content;
    if (text) return { text: text.trim() };
    return { text: FALLBACK_NO_VISION };
  } catch (e) {
    const msg = e.message || '';
    if (msg.includes('quota') || msg.includes('exceeded')) return { text: OPENAI_QUOTA_MSG };
    return { text: msg || 'Failed to analyze image. Try again or describe in Ask AI.' };
  }
}

async function smartSearchParse(query) {
  const prompt = `You are a search parser for a health booking app. Extract from the user query (Hindi or English) and reply with ONLY this JSON, no other text: {"serviceType":"doctor|nurse|compounder|massage_therapist|physiotherapist|ambulance|null","district":"extracted district or null","isEmergency":true|false}. If they mention emergency or urgent, set isEmergency true. User query: ${String(query).slice(0, 300)}`;
  const result = await generateContent(prompt, { temperature: 0.2 });
  if (result.error) return result;
  try {
    const json = JSON.parse(result.text.replace(/[\s\S]*?(\{[\s\S]*?\})[\s\S]*/, '$1'));
    return {
      serviceType: json.serviceType || null,
      district: json.district || null,
      isEmergency: !!json.isEmergency,
    };
  } catch (_) {
    return { serviceType: null, district: null, isEmergency: false };
  }
}

const DEFAULT_FEES_BY_SERVICE = {
  doctor: 500,
  nurse: 350,
  compounder: 250,
  massage_therapist: 400,
  physiotherapist: 450,
  ambulance: 800,
};

function getDefaultSuggestedFee(serviceType, currentFee) {
  const n = Number(currentFee);
  if (n > 0) return n;
  return DEFAULT_FEES_BY_SERVICE[serviceType] || 300;
}

async function suggestPricing(serviceType, district, currentFee) {
  const prompt = `You are a pricing advisor for a home-visit health service. Service: ${serviceType}. Area: ${district || 'not specified'}. Current fee: ${currentFee || 'not set'} INR. Suggest a reasonable consultation fee in INR (single number) and one short reason. Reply ONLY with JSON: {"suggestedAmount":<number>,"reason":"<short reason>"}.`;
  const result = await generateContent(prompt, { temperature: 0.3 });
  if (result.error) {
    const amount = getDefaultSuggestedFee(serviceType, currentFee);
    return {
      suggestedAmount: amount,
      reason: `Suggested for ${serviceType}${district ? ` in ${district}` : ''}. (AI unavailable – add GROQ_API_KEY in backend .env for smart suggestions.)`,
    };
  }
  try {
    const json = JSON.parse(result.text.replace(/[\s\S]*?(\{[\s\S]*?\})[\s\S]*/, '$1'));
    const amount = Math.round(Number(json.suggestedAmount) || 0);
    return { suggestedAmount: amount > 0 ? amount : getDefaultSuggestedFee(serviceType, currentFee), reason: json.reason || 'Based on area and service type.' };
  } catch (_) {
    return { suggestedAmount: getDefaultSuggestedFee(serviceType, currentFee), reason: 'Default suggestion.' };
  }
}

async function optimizeProfileBio(qualification, experience, serviceType) {
  const prompt = `Write a short professional bio (2-3 sentences, under 200 chars) for a ${serviceType} profile. Qualification: ${qualification || 'Not specified'}. Experience: ${experience || 'Not specified'}. Output only the bio text, no quotes or labels.`;
  const result = await generateContent(prompt, { temperature: 0.5 });
  if (result.error) return result;
  return { bio: (result.text || '').slice(0, 300).trim() };
}

module.exports = {
  generateContent,
  suggestServiceFromSymptom,
  explainHealthReport,
  smartSearchParse,
  suggestPricing,
  optimizeProfileBio,
};
