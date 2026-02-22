/**
 * AI routes (Groq free tier) – symptom → service, smart search, pricing, profile. Health report = text-only message.
 */
const express = require('express');
const { protect, providerOnly } = require('../middleware/auth');
const {
  suggestServiceFromSymptom,
  explainHealthReport,
  smartSearchParse,
  suggestPricing,
  optimizeProfileBio,
} = require('../services/geminiService');

const router = express.Router();

/** GET /ai/status – Check if AI is configured. Does not require auth. */
router.get('/status', (req, res) => {
  const groq = !!(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim());
  const openai = !!(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim());
  res.json({
    configured: groq,
    message: groq ? 'GROQ_API_KEY is set (Ask AI, Smart Search)' : 'Add GROQ_API_KEY to backend .env (https://console.groq.com)',
    healthReportVision: openai,
    healthReportMessage: openai ? 'Health report image analysis (OpenAI) is enabled' : 'Add OPENAI_API_KEY for health report image analysis (https://platform.openai.com/api-keys)',
  });
});

/** POST /ai/suggest-service – AI Health Assistant: symptom text → suggested service type */
router.post('/suggest-service', protect, async (req, res) => {
  try {
    const { symptom, text } = req.body;
    const input = symptom || text || '';
    if (!input.trim()) {
      return res.status(400).json({ message: 'Provide symptom or text describing your need' });
    }
    const result = await suggestServiceFromSymptom(input);
    if (result.error) {
      console.error('[AI suggest-service]', result.error);
      return res.status(502).json({ message: result.error });
    }
    res.json({ suggestedService: result.serviceType, reason: result.reason });
  } catch (e) {
    console.error('[AI suggest-service]', e.message);
    res.status(500).json({ message: e.message || 'Server error' });
  }
});

/** POST /ai/health-report – Upload prescription/report image (base64) → AI explanation */
router.post('/health-report', protect, async (req, res) => {
  try {
    let base64 = req.body.image || req.body.base64 || req.body.data;
    const mimeType = req.body.mimeType || 'image/jpeg';
    if (typeof base64 !== 'string') {
      return res.status(400).json({ message: 'Send image as base64 string in body: image or base64' });
    }
    base64 = base64.replace(/^data:image\/\w+;base64,/, '');
    const result = await explainHealthReport(base64, mimeType);
    if (result.error) {
      return res.status(502).json({ message: result.error });
    }
    res.json({ explanation: result.text });
  } catch (e) {
    res.status(500).json({ message: e.message || 'Server error' });
  }
});

/** POST /ai/smart-search – Natural language query → { serviceType, district, isEmergency } */
router.post('/smart-search', protect, async (req, res) => {
  try {
    const query = req.body.query || req.body.q || req.body.text || '';
    if (!query.trim()) return res.status(400).json({ message: 'query required' });
    const result = await smartSearchParse(query);
    if (result.error) {
      console.error('[AI smart-search]', result.error);
      return res.status(502).json({ message: result.error });
    }
    res.json(result);
  } catch (e) {
    console.error('[AI smart-search]', e.message);
    res.status(500).json({ message: e.message || 'Server error' });
  }
});

/** POST /ai/suggest-pricing – Provider: get suggested consultation fee (area, demand). Returns default if AI unavailable. */
router.post('/suggest-pricing', protect, providerOnly, async (req, res) => {
  try {
    const Provider = require('../models/Provider');
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).lean();
    if (!provider) return res.status(404).json({ message: 'Provider profile not found' });
    const district = req.body.district || provider.coverageAreas?.[0]?.district || '';
    const result = await suggestPricing(provider.serviceType, district, provider.consultationFee);
    res.json({ suggestedAmount: result.suggestedAmount, reason: result.reason });
  } catch (e) {
    res.status(500).json({ message: e.message || 'Server error' });
  }
});

/** POST /ai/optimize-profile – Provider: get suggested bio text */
router.post('/optimize-profile', protect, providerOnly, async (req, res) => {
  try {
    const Provider = require('../models/Provider');
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).lean();
    if (!provider) return res.status(404).json({ message: 'Provider profile not found' });
    const result = await optimizeProfileBio(provider.qualification, provider.experience, provider.serviceType);
    if (result.error) return res.status(502).json({ message: result.error });
    res.json(result);
  } catch (e) {
    res.status(500).json({ message: e.message || 'Server error' });
  }
});

module.exports = router;
