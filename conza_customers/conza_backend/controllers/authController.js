const { signToken, signRefreshToken, verifyRefreshToken } = require('../utils/jwt');
const User = require('../models/User');
const { withCache, invalidateCache } = require('../utils/cacheHelpers');
const { getRedis } = require('../config/redis');
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

const round3 = (n) => Math.round(parseFloat(n) * 1000) / 1000;

// ── POST /api/auth/signup ──────────────────────────────────────────────────────
const signup = async (req, res) => {
  try {
    const { fullName, username, phone, email, password, latitude, longitude, locationText } = req.body;

    if (!fullName || !username || !phone || !password) {
      return res.status(400).json({ success: false, message: 'fullName, username, phone, and password are required' });
    }

    const existing = await User.findOne({
      $or: [{ phone }, { username: username.toLowerCase() }],
    }).lean();

    if (existing) {
      if (existing.phone === phone)
        return res.status(400).json({ success: false, message: 'Phone number already registered' });
      return res.status(400).json({ success: false, message: 'Username already taken' });
    }

    const coords = (latitude && longitude)
      ? [parseFloat(longitude), parseFloat(latitude)]
      : [0, 0];

    const user = await User.create({
      fullName,
      username,
      phone,
      email: email || undefined,
      password,
      locationText: locationText || '',
      location: { type: 'Point', coordinates: coords },
      locationUpdatedAt: (latitude && longitude) ? new Date() : null,
    });

    const token = signToken({ id: user._id });
    const refreshToken = signRefreshToken({ id: user._id });

    res.status(201).json({
      success: true,
      message: 'Account created successfully',
      token,
      refreshToken,
      user: {
        _id:            user._id,
        fullName:       user.fullName,
        username:       user.username,
        phone:          user.phone,
        email:          user.email,
        locationText:   user.locationText,
        memberSince:    user.memberSince,
        profileImage:   user.profileImage,
        location:       user.location,
        savedAddresses: user.savedAddresses,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── POST /api/auth/login ───────────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({ success: false, message: 'Phone and password are required' });
    }

    const user = await User.findOne({ phone });
    if (!user || !(await user.matchPassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    const token = signToken({ id: user._id });
    const refreshToken = signRefreshToken({ id: user._id });

    res.json({
      success: true,
      token,
      refreshToken,
      user: {
        _id:            user._id,
        fullName:       user.fullName,
        username:       user.username,
        phone:          user.phone,
        email:          user.email,
        locationText:   user.locationText,
        memberSince:    user.memberSince,
        profileImage:   user.profileImage,
        location:       user.location,
        savedAddresses: user.savedAddresses,
        status:         user.status,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── POST /api/auth/refresh ─────────────────────────────────────────────────────
// Rotates refresh tokens and issues fresh access tokens (Issue #39)
const refreshToken = async (req, res) => {
  try {
    const { refreshToken: tokenInput } = req.body;
    if (!tokenInput) {
      return res.status(400).json({ success: false, message: 'Refresh token is required' });
    }

    const redis = getRedis();
    try {
      const isBlacklisted = await redis.get(`blacklist:refresh:${tokenInput}`);
      if (isBlacklisted) {
        return res.status(401).json({ success: false, message: 'Refresh token has been revoked' });
      }
    } catch (_) {}

    let decoded;
    try {
      decoded = verifyRefreshToken(tokenInput);
    } catch (err) {
      return res.status(401).json({ success: false, message: 'Invalid or expired refresh token' });
    }

    const user = await User.findById(decoded.id).select('_id status').lean();
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }
    if (user.status === 'suspended') {
      return res.status(403).json({ success: false, message: 'Account is suspended' });
    }

    // Blacklist old refresh token
    try {
      await redis.set(`blacklist:refresh:${tokenInput}`, '1', 'EX', 30 * 86400);
    } catch (_) {}

    const newAccessToken = signToken({ id: user._id });
    const newRefreshToken = signRefreshToken({ id: user._id });

    return res.json({
      success: true,
      token: newAccessToken,
      refreshToken: newRefreshToken,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/auth/me ───────────────────────────────────────────────────────────
// Optimized profile & booking aggregates with short cache (Issue #44)
const getMe = async (req, res) => {
  try {
    const userId = req.user._id.toString();
    const cacheKey = `user:me:${userId}`;

    const data = await withCache(cacheKey, 30, async () => {
      const Booking = require('../models/Booking');

      const [user, bookingsCount, activeBookings] = await Promise.all([
        User.findById(userId)
          .select('-password')
          .populate('savedWorkers', 'fullName category rating minCharge profileImage')
          .lean(),
        Booking.countDocuments({ user: userId, status: 'completed' }),
        Booking.countDocuments({
          user: userId,
          status: { $in: ['pending', 'accepted', 'arrived', 'in_progress'] },
        }),
      ]);

      if (!user) return null;

      return {
        ...user,
        projectsCompleted: bookingsCount,
        activeSites:       activeBookings,
      };
    });

    if (!data) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({
      success: true,
      user: data,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── PUT /api/auth/update-location ─────────────────────────────────────────────
const updateLocation = async (req, res) => {
  try {
    const { latitude, longitude, locationText } = req.body;

    if (!latitude || !longitude) {
      return res.status(400).json({ success: false, message: 'latitude and longitude are required' });
    }

    await User.findByIdAndUpdate(req.user._id, {
      location: { type: 'Point', coordinates: [parseFloat(longitude), parseFloat(latitude)] },
      locationText:      locationText || req.user.locationText,
      locationUpdatedAt: new Date(),
    });

    await invalidateCache(`user:session:${req.user._id}`, `user:me:${req.user._id}`);

    res.json({ success: true, message: 'Location updated' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── PUT /api/auth/update-profile ──────────────────────────────────────────────
const updateProfile = async (req, res) => {
  try {
    const { fullName, email, locationText } = req.body;

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { fullName, email, locationText },
      { new: true, runValidators: true }
    ).select('-password');

    // Bust user session & me caches so next auth request reads updated data
    await invalidateCache(`user:session:${req.user._id}`, `user:me:${req.user._id}`);

    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/auth/reverse-geocode ─────────────────────────────────────────────
// Coordinate-bucketed reverse geocoding with 24h Redis cache (Issue #43)
const reverseGeocode = async (req, res) => {
  try {
    const { lat, lng } = req.query;

    if (!lat || !lng) {
      return res.status(400).json({ success: false, message: 'lat and lng are required' });
    }

    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    if (isNaN(parsedLat) || isNaN(parsedLng)) {
      return res.status(400).json({ success: false, message: 'Invalid coordinates' });
    }

    // Coordinate bucket (~110m resolution) avoids duplicate provider queries
    const bucketLat = round3(parsedLat);
    const bucketLng = round3(parsedLng);
    const cacheKey = `geocode:${bucketLat}:${bucketLng}`;

    const cachedResult = await withCache(cacheKey, 86400, async () => {
      const apiKey = process.env.MAPPLS_API_KEY;
      if (!apiKey) {
        return { error: 'API_KEY_MISSING' };
      }

      const url = `https://apis.mappls.com/advancedmaps/v1/${apiKey}/rev_geocode?lat=${parsedLat}&lng=${parsedLng}&region=IND`;
      const response = await fetch(url);
      const data = await response.json();

      if (data.results && data.results.length > 0) {
        const r = data.results[0];

        const houseNumber = r.houseNumber || '';
        const houseName   = r.houseName   || '';
        const street      = r.street      || '';
        const area        = r.subLocality || r.locality || '';
        const city        = r.city        || r.district || '';
        const district    = r.district    || '';
        const state       = r.state       || '';
        const pincode     = r.pincode     || '';

        const fullAddress = [houseNumber, houseName, street, area]
          .filter(Boolean)
          .join(', ');

        const locationText = [area, city, state].filter(Boolean).join(', ');

        return {
          found: true,
          locationText,
          address: {
            houseNumber,
            houseName,
            street,
            area,
            city,
            district,
            state,
            pincode,
            fullAddress,
          },
        };
      }
      return { found: false };
    });

    if (cachedResult?.error === 'API_KEY_MISSING') {
      return res.status(500).json({ success: false, message: 'Mappls API key missing on server' });
    }

    if (cachedResult?.found) {
      return res.json({
        success: true,
        locationText: cachedResult.locationText,
        address: cachedResult.address,
      });
    }

    return res.status(404).json({ success: false, message: 'Address not found' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/auth/search-places ───────────────────────────────────────────────
// Mappls Autosuggest proxy (keeps MAPPLS_API_KEY on the server, 1h Redis cache)
const searchPlaces = async (req, res) => {
  try {
    const query = String(req.query.query || '').trim();
    if (query.length < 3) {
      return res.status(400).json({ success: false, message: 'query must be at least 3 characters' });
    }
    if (query.length > 100) {
      return res.status(400).json({ success: false, message: 'query is too long' });
    }

    const apiKey = process.env.MAPPLS_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ success: false, message: 'Mappls API key missing on server' });
    }

    const biasLat = parseFloat(req.query.lat);
    const biasLng = parseFloat(req.query.lng);
    const hasBias = !isNaN(biasLat) && !isNaN(biasLng);
    const biasKey = hasBias
      ? `${(Math.round(biasLat * 10) / 10).toFixed(1)}:${(Math.round(biasLng * 10) / 10).toFixed(1)}`
      : 'none';
    const cacheKey = `placesearch:v2:${encodeURIComponent(query.toLowerCase())}:${biasKey}`;

    const places = await withCache(cacheKey, 3600, async () => {
      if (apiKey) {
        const url =
          `https://search.mappls.com/search/places/autosuggest/json` +
          `?query=${encodeURIComponent(query)}&region=IND` +
          (hasBias ? `&location=${biasLat},${biasLng}` : '') +
          `&access_token=${encodeURIComponent(apiKey)}`;

        const response = await fetch(url);
        if (response.status === 204) return [];
        if (response.ok) {
          const data = await response.json();
          const list = Array.isArray(data.suggestedLocations) ? data.suggestedLocations : [];
          return list
            .map((p, i) => ({
              placeId:   `${p.eLoc || p.mapplsPin || 'p'}-${i}`,
              name:      p.placeName || '',
              address:   p.placeAddress || '',
              latitude:  parseFloat(p.latitude),
              longitude: parseFloat(p.longitude),
            }))
            .filter((p) => p.name && !isNaN(p.latitude) && !isNaN(p.longitude))
            .slice(0, 8);
        }
        // Static REST keys return 401/403 on Mappls Autosuggest (which expects OAuth2); fall through to Nominatim
        if (response.status !== 401 && response.status !== 403) {
          const err = new Error(`Mappls search failed (${response.status})`);
          err.status = response.status;
          throw err;
        }
      }

      // Photon (Komoot) supports fuzzy / prefix autocomplete with lat/lon bias
      const photonParams = new URLSearchParams({ q: query, limit: '15', lang: 'en' });
      if (hasBias) {
        photonParams.set('lat', String(biasLat));
        photonParams.set('lon', String(biasLng));
      }
      try {
        const pRes = await fetch(`https://photon.komoot.io/api/?${photonParams.toString()}`, {
          headers: { 'User-Agent': 'ConzaApp/1.0' },
        });
        if (pRes.ok) {
          const pData = await pRes.json();
          const features = Array.isArray(pData.features) ? pData.features : [];
          const mapped = features
            .filter((f) => {
              const cc = (f.properties?.countrycode || '').toUpperCase();
              return !cc || cc === 'IN';
            })
            .map((f, i) => {
              const pr = f.properties || {};
              const coords = f.geometry?.coordinates || [];
              const lng = parseFloat(coords[0]);
              const lat = parseFloat(coords[1]);
              const name = pr.name || pr.street || pr.district || pr.city || '';
              const seen = new Set([name.toLowerCase()]);
              const addrParts = [pr.street, pr.locality, pr.district, pr.city || pr.county, pr.state, pr.postcode]
                .filter((part) => {
                  if (!part) return false;
                  const key = String(part).toLowerCase();
                  if (seen.has(key)) return false;
                  seen.add(key);
                  return true;
                });
              return {
                placeId:   `ph-${pr.osm_type || 'n'}${pr.osm_id || i}`,
                name,
                address:   addrParts.join(', '),
                latitude:  lat,
                longitude: lng,
              };
            })
            .filter((p) => p.name && !isNaN(p.latitude) && !isNaN(p.longitude))
            .slice(0, 8);
          if (mapped.length > 0) return mapped;
        }
      } catch (_) {
        // Fall back to Nominatim below
      }

      const nomParams = new URLSearchParams({
        q: query,
        format: 'json',
        addressdetails: '1',
        countrycodes: 'in',
        limit: '8',
      });
      if (hasBias) {
        const d = 0.45;
        nomParams.set('viewbox', `${biasLng - d},${biasLat + d},${biasLng + d},${biasLat - d}`);
      }
      const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?${nomParams.toString()}`, {
        headers: { 'User-Agent': 'ConzaApp/1.0' },
      });
      if (!nomRes.ok) {
        const err = new Error(`Place search failed (${nomRes.status})`);
        err.status = nomRes.status;
        throw err;
      }
      const nomData = await nomRes.json();
      return (Array.isArray(nomData) ? nomData : [])
        .map((p, i) => {
          const parts = String(p.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);
          const name = p.name || parts[0] || '';
          const address = parts.slice(1).join(', ');
          return {
            placeId:   `nom-${p.place_id || i}`,
            name,
            address,
            latitude:  parseFloat(p.lat),
            longitude: parseFloat(p.lon),
          };
        })
        .filter((p) => p.name && !isNaN(p.latitude) && !isNaN(p.longitude))
        .slice(0, 8);
    });

    return res.json({ success: true, places });
  } catch (err) {
    const status = err.status === 401 || err.status === 403 ? 502 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
};

// ── GET /api/auth/addresses ────────────────────────────────────────────────────
const getSavedAddresses = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('savedAddresses').lean();
    res.json({ success: true, addresses: user.savedAddresses || [] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── POST /api/auth/addresses ───────────────────────────────────────────────────
const addSavedAddress = async (req, res) => {
  try {
    const { label, address, latitude, longitude, landmark, houseNo, building, street, area, city, district, state, pincode } = req.body;

    if (!label || !address || latitude == null || longitude == null) {
      return res.status(400).json({
        success: false,
        message: 'label, address, latitude and longitude are required',
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        $push: {
          savedAddresses: {
            label:     label.trim(),
            address:   address.trim(),
            latitude:  parseFloat(latitude),
            longitude: parseFloat(longitude),
            landmark:  (landmark || '').trim(),
            houseNo:   (houseNo || '').trim(),
            building:  (building || '').trim(),
            street:    (street || '').trim(),
            area:      (area || '').trim(),
            city:      (city || '').trim(),
            district:  (district || '').trim(),
            state:     (state || '').trim(),
            pincode:   (pincode || '').trim(),
          },
        },
      },
      { new: true, runValidators: true }
    ).select('savedAddresses');

    await invalidateCache(`user:session:${req.user._id}`, `user:me:${req.user._id}`);

    const newAddress = user.savedAddresses[user.savedAddresses.length - 1];
    res.status(201).json({ success: true, address: newAddress, addresses: user.savedAddresses });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── PUT /api/auth/addresses/:addressId ────────────────────────────────────────
const updateSavedAddress = async (req, res) => {
  try {
    const { addressId } = req.params;
    const { label, address, latitude, longitude, landmark, houseNo, building, street, area, city, district, state, pincode } = req.body;

    if (!label) {
      return res.status(400).json({ success: false, message: 'label is required' });
    }

    const updateFields = {};
    if (label     != null) updateFields['savedAddresses.$.label']     = label.trim();
    if (address   != null) updateFields['savedAddresses.$.address']   = address.trim();
    if (latitude  != null) updateFields['savedAddresses.$.latitude']  = parseFloat(latitude);
    if (longitude != null) updateFields['savedAddresses.$.longitude'] = parseFloat(longitude);
    if (landmark  != null) updateFields['savedAddresses.$.landmark']  = landmark.trim();
    if (houseNo   != null) updateFields['savedAddresses.$.houseNo']   = houseNo.trim();
    if (building  != null) updateFields['savedAddresses.$.building']  = building.trim();
    if (street    != null) updateFields['savedAddresses.$.street']    = street.trim();
    if (area      != null) updateFields['savedAddresses.$.area']      = area.trim();
    if (city      != null) updateFields['savedAddresses.$.city']      = city.trim();
    if (district  != null) updateFields['savedAddresses.$.district']  = district.trim();
    if (state     != null) updateFields['savedAddresses.$.state']     = state.trim();
    if (pincode   != null) updateFields['savedAddresses.$.pincode']   = pincode.trim();

    const user = await User.findOneAndUpdate(
      { _id: req.user._id, 'savedAddresses._id': addressId },
      { $set: updateFields },
      { new: true, runValidators: true }
    ).select('savedAddresses');

    if (!user) {
      return res.status(404).json({ success: false, message: 'Address not found' });
    }

    await invalidateCache(`user:session:${req.user._id}`, `user:me:${req.user._id}`);

    res.json({ success: true, addresses: user.savedAddresses });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── DELETE /api/auth/addresses/:addressId ─────────────────────────────────────
const deleteSavedAddress = async (req, res) => {
  try {
    const { addressId } = req.params;

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $pull: { savedAddresses: { _id: addressId } } },
      { new: true }
    ).select('savedAddresses');

    await invalidateCache(`user:session:${req.user._id}`, `user:me:${req.user._id}`);

    res.json({ success: true, addresses: user.savedAddresses });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = {
  signup,
  login,
  refreshToken,
  getMe,
  updateLocation,
  updateProfile,
  reverseGeocode,
  searchPlaces,
  getSavedAddresses,
  addSavedAddress,
  updateSavedAddress,
  deleteSavedAddress,
};
