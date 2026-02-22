const express = require('express');
const router = express.Router();

const GOOGLE_KEY = process.env.GOOGLE_API_KEY || process.env.NEXT_PUBLIC_GOOGLEAPIKEY;

router.get('/places/autocomplete', async (req, res) => {
  if (!GOOGLE_KEY) {
    return res.status(503).json({ message: 'Google API key not configured' });
  }
  const { input, type } = req.query;
  if (!input || input.length < 2) {
    return res.json({ predictions: [] });
  }
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/place/autocomplete/json');
    url.searchParams.set('input', input);
    url.searchParams.set('key', GOOGLE_KEY);
    url.searchParams.set('components', 'country:in');
    if (type === 'hospital' || type === 'establishment') {
      url.searchParams.set('types', 'establishment');
    } else {
      url.searchParams.set('types', 'geocode');
    }

    const resp = await fetch(url.toString());
    const data = await resp.json();
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      return res.status(400).json({ message: data.error_message || 'Places API error' });
    }
    res.json({
      predictions: (data.predictions || []).map((p) => ({
        place_id: p.place_id,
        description: p.description,
        structured_formatting: p.structured_formatting,
      })),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/places/details', async (req, res) => {
  if (!GOOGLE_KEY) {
    return res.status(503).json({ message: 'Google API key not configured' });
  }
  const { place_id } = req.query;
  if (!place_id) {
    return res.status(400).json({ message: 'place_id required' });
  }
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/place/details/json');
    url.searchParams.set('place_id', place_id);
    url.searchParams.set('key', GOOGLE_KEY);

    const resp = await fetch(url.toString());
    const data = await resp.json();
    if (data.status !== 'OK') {
      return res.status(400).json({ message: data.error_message || 'Place details error' });
    }

    const result = data.result || {};
    const components = result.address_components || [];
    const extract = (types) => {
      const c = components.find((x) => types.some((t) => x.types.includes(t)));
      return c?.long_name || '';
    };
    const geom = result.geometry?.location || {};

    const location = {
      name: result.name || '',
      address: result.formatted_address || '',
      state: extract(['administrative_area_level_1']),
      district: extract(['administrative_area_level_2', 'sublocality_level_1']),
      village: extract(['sublocality_level_2', 'sublocality', 'locality', 'administrative_area_level_3']),
      pincode: extract(['postal_code']),
      lat: geom.lat ? parseFloat(geom.lat) : null,
      lng: geom.lng ? parseFloat(geom.lng) : null,
    };
    res.json(location);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/geocode', async (req, res) => {
  if (!GOOGLE_KEY) {
    return res.status(503).json({ message: 'Google API key not configured' });
  }
  const { address } = req.query;
  if (!address || address.length < 3) {
    return res.status(400).json({ message: 'address required (min 3 chars)' });
  }
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('address', address);
    url.searchParams.set('key', GOOGLE_KEY);
    url.searchParams.set('components', 'country:IN');

    const resp = await fetch(url.toString());
    const data = await resp.json();
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      return res.status(400).json({ message: data.error_message || 'Geocoding error' });
    }
    const r = data.results?.[0];
    if (!r) return res.json({ address: '', state: '', district: '', village: '', pincode: '' });

    const components = r.address_components || [];
    const extract = (types) => {
      const c = components.find((x) => types.some((t) => x.types.includes(t)));
      return c?.long_name || '';
    };

    res.json({
      address: r.formatted_address || '',
      state: extract(['administrative_area_level_1']),
      district: extract(['administrative_area_level_2', 'sublocality_level_1']),
      village: extract(['sublocality_level_2', 'sublocality', 'locality', 'administrative_area_level_3']),
      pincode: extract(['postal_code']),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/reverse-geocode', async (req, res) => {
  if (!GOOGLE_KEY) {
    return res.status(503).json({ message: 'Google API key not configured' });
  }
  const { lat, lng } = req.query;
  if (!lat || !lng) {
    return res.status(400).json({ message: 'lat and lng required' });
  }
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${lat},${lng}`);
    url.searchParams.set('key', GOOGLE_KEY);
    url.searchParams.set('result_type', 'street_address|premise|sublocality|locality|administrative_area_level_1|administrative_area_level_2|postal_code');

    const resp = await fetch(url.toString());
    const data = await resp.json();
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      return res.status(400).json({ message: data.error_message || 'Geocoding error' });
    }
    const r = data.results?.[0];
    if (!r) return res.json({ address: '', state: '', district: '', village: '', pincode: '', lat: null, lng: null });

    const components = r.address_components || [];
    const extract = (types) => {
      const c = components.find((x) => types.some((t) => x.types.includes(t)));
      return c?.long_name || '';
    };

    res.json({
      address: r.formatted_address || '',
      state: extract(['administrative_area_level_1']),
      district: extract(['administrative_area_level_2', 'sublocality_level_1']),
      village: extract(['sublocality_level_2', 'sublocality', 'locality', 'administrative_area_level_3']) || extract(['administrative_area_level_2']),
      pincode: extract(['postal_code']),
      lat: parseFloat(lat),
      lng: parseFloat(lng),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
